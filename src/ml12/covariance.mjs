// Mahalanobis / robust covariance (MCD) and PCA reconstruction detectors.
import { BaseDetector } from "./base.mjs";
import {
  assertMatrix,
  centerData,
  columnMeans,
  covarianceMatrix,
  determinant,
  dot,
  matVec,
  quadraticForm,
  regularizedInverse,
  symmetricEigen,
} from "./linalg.mjs";
import { makeRng } from "./rng.mjs";
import { chiSquareCdfApprox, ledoitWolfShrinkage, median } from "./stats.mjs";

export function mahalanobisDistances(X, location, precision) {
  return X.map((x) => {
    const diff = x.map((v, j) => v - location[j]);
    return Math.sqrt(Math.max(0, quadraticForm(diff, precision)));
  });
}

export function minimumCovarianceDeterminant(X, options = {}) {
  // Fast-MCD style: random starts refined by concentration steps (C-steps),
  // keeping the h-subset with the smallest covariance determinant.
  const { n, dim } = assertMatrix(X);
  const supportFraction = options.supportFraction ?? 0.75;
  const h = Math.max(dim + 2, Math.floor(supportFraction * n));
  const starts = options.starts ?? 40;
  const rng = makeRng(options.seed ?? 42);
  let best = null;

  const evaluateSubset = (indices) => {
    const subset = indices.map((i) => X[i]);
    const location = columnMeans(subset);
    const covariance = covarianceMatrix(subset, location, 1e-6);
    return { location, covariance, det: Math.abs(determinant(covariance)) };
  };

  for (let start = 0; start < starts; start++) {
    let indices = rng.sampleIndices(n, Math.min(n, Math.max(dim + 2, h)), false);
    let current = evaluateSubset(indices);
    for (let step = 0; step < 12; step++) {
      const precision = regularizedInverse(current.covariance, 1e-6);
      const distances = mahalanobisDistances(X, current.location, precision);
      const order = distances
        .map((d, i) => ({ d, i }))
        .sort((a, b) => a.d - b.d)
        .slice(0, h)
        .map((entry) => entry.i);
      const refined = evaluateSubset(order);
      indices = order;
      if (Math.abs(refined.det - current.det) <= 1e-12 * (1 + current.det)) {
        current = refined;
        break;
      }
      current = refined;
    }
    if (best === null || current.det < best.det) {
      best = { ...current, support: indices.slice() };
    }
  }

  // Consistency / reweighting step: keep points inside the 97.5% ellipsoid.
  const precision = regularizedInverse(best.covariance, 1e-6);
  const distances = mahalanobisDistances(X, best.location, precision);
  const cutoff = Math.sqrt(chiSquareQuantileApprox(0.975, dim));
  const kept = [];
  for (let i = 0; i < n; i++) {
    if (distances[i] <= cutoff) kept.push(i);
  }
  let location = best.location;
  let covariance = best.covariance;
  if (kept.length > dim + 1) {
    const subset = kept.map((i) => X[i]);
    location = columnMeans(subset);
    covariance = covarianceMatrix(subset, location, 1e-6);
  }
  return { location, covariance, support: best.support, h, kept };
}

export function chiSquareQuantileApprox(p, df) {
  // Inverse Wilson-Hilferty using a normal quantile approximation.
  const z = normalQuantileApprox(p);
  const term = 1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df));
  return df * Math.pow(Math.max(term, 0), 3);
}

function normalQuantileApprox(p) {
  // Beasley-Springer-Moro style rational approximation.
  const a = [2.50662823884, -18.61500062529, 41.39119773534, -25.44106049637];
  const b = [-8.4735109309, 23.08336743743, -21.06224101826, 3.13082909833];
  const c = [0.3374754822726147, 0.9761690190917186, 0.1607979714918209,
    0.0276438810333863, 0.0038405729373609, 0.0003951896511919,
    0.0000321767881768, 0.0000002888167364, 0.0000003960315187];
  const y = p - 0.5;
  if (Math.abs(y) < 0.42) {
    const r = y * y;
    const numerator = (((a[3] * r + a[2]) * r + a[1]) * r + a[0]) * y;
    const denominator = (((b[3] * r + b[2]) * r + b[1]) * r + b[0]) * r + 1;
    return numerator / denominator;
  }
  let r = y < 0 ? p : 1 - p;
  r = Math.log(-Math.log(r));
  let x = c[0];
  for (let i = 1; i < c.length; i++) x += c[i] * Math.pow(r, i);
  return y < 0 ? -x : x;
}

export class MahalanobisDetector extends BaseDetector {
  constructor(options = {}) {
    super(options);
    this.robust = options.robust ?? true;
    this.shrinkage = options.shrinkage ?? null; // null -> Ledoit-Wolf estimate
    this.supportFraction = options.supportFraction ?? 0.75;
    this.seed = options.seed ?? 42;
    this.location = null;
    this.covariance = null;
    this.precision = null;
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    if (this.robust && X.length > dim + 4) {
      const mcd = minimumCovarianceDeterminant(X, {
        supportFraction: this.supportFraction,
        seed: this.seed,
      });
      this.location = mcd.location;
      this.covariance = mcd.covariance;
      this.support = mcd.support;
    } else {
      this.location = columnMeans(X);
      const shrinkage = this.shrinkage ?? ledoitWolfShrinkage(X);
      this.covariance = covarianceMatrix(X, this.location, shrinkage);
      this.appliedShrinkage = shrinkage;
    }
    if (this.shrinkage !== null && this.shrinkage > 0 && this.robust) {
      const target =
        this.covariance.reduce((acc, row, i) => acc + row[i], 0) / dim;
      for (let i = 0; i < dim; i++) {
        for (let j = 0; j < dim; j++) {
          const goal = i === j ? target : 0;
          this.covariance[i][j] =
            (1 - this.shrinkage) * this.covariance[i][j] +
            this.shrinkage * goal;
        }
      }
    }
    this.precision = regularizedInverse(this.covariance, 1e-8);
    return this.finishFit(X);
  }

  score(X) {
    if (!this.precision) throw new Error("MahalanobisDetector not fitted");
    this.checkInput(X);
    return mahalanobisDistances(X, this.location, this.precision);
  }

  pValues(X) {
    // Approximate upper-tail probability under the fitted Gaussian.
    return this.score(X).map(
      (d) => 1 - chiSquareCdfApprox(d * d, this.dim),
    );
  }

  logLikelihood(X) {
    const det = Math.abs(determinant(this.covariance)) || 1e-300;
    const constant =
      -0.5 * (this.dim * Math.log(2 * Math.PI) + Math.log(det));
    return this.score(X).map((d) => constant - 0.5 * d * d);
  }

  toJSON() {
    return {
      type: "MahalanobisDetector",
      contamination: this.contamination,
      robust: this.robust,
      shrinkage: this.shrinkage,
      supportFraction: this.supportFraction,
      seed: this.seed,
      dim: this.dim,
      location: this.location,
      covariance: this.covariance,
      precision: this.precision,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new MahalanobisDetector(data);
    model.dim = data.dim;
    model.location = data.location;
    model.covariance = data.covariance;
    model.precision = data.precision;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class GaussianMixtureDetector extends BaseDetector {
  // Diagonal-covariance GMM fitted with EM; score = -log likelihood.
  constructor(options = {}) {
    super(options);
    this.components = options.components ?? 3;
    this.maxIterations = options.maxIterations ?? 100;
    this.seed = options.seed ?? 42;
    this.regularization = options.regularization ?? 1e-6;
    this.means = null;
    this.variances = null;
    this.weights = null;
    this.logLikelihoodHistory = [];
  }

  componentLogDensity(x, component) {
    let total = Math.log(Math.max(this.weights[component], 1e-12));
    for (let j = 0; j < x.length; j++) {
      const variance = Math.max(this.variances[component][j], 1e-12);
      const diff = x[j] - this.means[component][j];
      total += -0.5 * (Math.log(2 * Math.PI * variance) + (diff * diff) / variance);
    }
    return total;
  }

  logLikelihoodOne(x) {
    const logs = [];
    for (let c = 0; c < this.components; c++) {
      logs.push(this.componentLogDensity(x, c));
    }
    const maxLog = Math.max(...logs);
    let sum = 0;
    for (const value of logs) sum += Math.exp(value - maxLog);
    return maxLog + Math.log(sum);
  }

  fit(X) {
    const { n, dim } = assertMatrix(X);
    this.dim = dim;
    const rng = makeRng(this.seed);
    const centers = rng.sampleIndices(n, Math.min(this.components, n), false);
    this.components = centers.length;
    this.means = centers.map((i) => X[i].slice());
    const globalVariance = new Array(dim).fill(0);
    const globalMean = columnMeans(X);
    for (const row of X) {
      for (let j = 0; j < dim; j++) {
        globalVariance[j] += (row[j] - globalMean[j]) ** 2;
      }
    }
    for (let j = 0; j < dim; j++) {
      globalVariance[j] = globalVariance[j] / Math.max(1, n - 1) + this.regularization;
    }
    this.variances = Array.from({ length: this.components }, () =>
      globalVariance.slice(),
    );
    this.weights = new Array(this.components).fill(1 / this.components);
    this.logLikelihoodHistory = [];
    let previous = -Infinity;
    for (let iteration = 0; iteration < this.maxIterations; iteration++) {
      // E-step.
      const responsibilities = X.map((x) => {
        const logs = [];
        for (let c = 0; c < this.components; c++) {
          logs.push(this.componentLogDensity(x, c));
        }
        const maxLog = Math.max(...logs);
        const exps = logs.map((v) => Math.exp(v - maxLog));
        const total = exps.reduce((a, b) => a + b, 0) || 1;
        return exps.map((v) => v / total);
      });
      // M-step.
      for (let c = 0; c < this.components; c++) {
        let mass = 0;
        for (let i = 0; i < n; i++) mass += responsibilities[i][c];
        mass = Math.max(mass, 1e-9);
        this.weights[c] = mass / n;
        for (let j = 0; j < dim; j++) {
          let meanSum = 0;
          for (let i = 0; i < n; i++) meanSum += responsibilities[i][c] * X[i][j];
          this.means[c][j] = meanSum / mass;
        }
        for (let j = 0; j < dim; j++) {
          let varSum = 0;
          for (let i = 0; i < n; i++) {
            const diff = X[i][j] - this.means[c][j];
            varSum += responsibilities[i][c] * diff * diff;
          }
          this.variances[c][j] = varSum / mass + this.regularization;
        }
      }
      let totalLogLikelihood = 0;
      for (const x of X) totalLogLikelihood += this.logLikelihoodOne(x);
      this.logLikelihoodHistory.push(totalLogLikelihood / n);
      if (Math.abs(totalLogLikelihood / n - previous) < 1e-7) break;
      previous = totalLogLikelihood / n;
    }
    return this.finishFit(X);
  }

  score(X) {
    if (!this.means) throw new Error("GaussianMixtureDetector not fitted");
    this.checkInput(X);
    return X.map((x) => -this.logLikelihoodOne(x));
  }

  responsibilities(X) {
    return X.map((x) => {
      const logs = [];
      for (let c = 0; c < this.components; c++) {
        logs.push(this.componentLogDensity(x, c));
      }
      const maxLog = Math.max(...logs);
      const exps = logs.map((v) => Math.exp(v - maxLog));
      const total = exps.reduce((a, b) => a + b, 0) || 1;
      return exps.map((v) => v / total);
    });
  }

  toJSON() {
    return {
      type: "GaussianMixtureDetector",
      contamination: this.contamination,
      components: this.components,
      maxIterations: this.maxIterations,
      seed: this.seed,
      regularization: this.regularization,
      dim: this.dim,
      means: this.means,
      variances: this.variances,
      weights: this.weights,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new GaussianMixtureDetector(data);
    model.dim = data.dim;
    model.means = data.means;
    model.variances = data.variances;
    model.weights = data.weights;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class PcaDetector extends BaseDetector {
  // PCA reconstruction error (SPE) optionally combined with Hotelling T2
  // inside the retained subspace.
  constructor(options = {}) {
    super(options);
    this.nComponents = options.nComponents ?? null;
    this.varianceExplained = options.varianceExplained ?? 0.9;
    this.combineT2 = options.combineT2 ?? true;
    this.mean = null;
    this.components = null;
    this.eigenvalues = null;
    this.allEigenvalues = null;
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    this.mean = columnMeans(X);
    const covariance = covarianceMatrix(X, this.mean, 1e-9);
    const eigen = symmetricEigen(covariance);
    this.allEigenvalues = eigen.values.map((v) => Math.max(v, 0));
    const totalVariance = this.allEigenvalues.reduce((a, b) => a + b, 0) || 1;
    let retained = this.nComponents;
    if (retained === null) {
      let cumulative = 0;
      retained = dim;
      for (let i = 0; i < dim; i++) {
        cumulative += this.allEigenvalues[i] / totalVariance;
        if (cumulative >= this.varianceExplained) {
          retained = i + 1;
          break;
        }
      }
      // Always leave at least one residual direction when possible.
      if (retained >= dim && dim > 1) retained = dim - 1;
    }
    retained = Math.max(1, Math.min(retained, dim));
    this.retained = retained;
    this.components = eigen.vectors.slice(0, retained);
    this.eigenvalues = this.allEigenvalues.slice(0, retained);
    this.residualEigenvalues = this.allEigenvalues.slice(retained);
    return this.finishFit(X);
  }

  project(X) {
    return X.map((x) => {
      const centered = x.map((v, j) => v - this.mean[j]);
      return this.components.map((component) => dot(centered, component));
    });
  }

  reconstruct(X) {
    const projections = this.project(X);
    return projections.map((coords) => {
      const out = this.mean.slice();
      coords.forEach((coord, c) => {
        for (let j = 0; j < this.dim; j++) {
          out[j] += coord * this.components[c][j];
        }
      });
      return out;
    });
  }

  reconstructionErrors(X) {
    const reconstructed = this.reconstruct(X);
    return X.map((x, i) => {
      let sum = 0;
      for (let j = 0; j < this.dim; j++) {
        const diff = x[j] - reconstructed[i][j];
        sum += diff * diff;
      }
      return sum;
    });
  }

  hotellingT2(X) {
    return this.project(X).map((coords) => {
      let total = 0;
      coords.forEach((coord, c) => {
        total += (coord * coord) / Math.max(this.eigenvalues[c], 1e-12);
      });
      return total;
    });
  }

  score(X) {
    if (!this.components) throw new Error("PcaDetector not fitted");
    this.checkInput(X);
    const spe = this.reconstructionErrors(X);
    if (!this.combineT2) return spe.map((v) => Math.sqrt(v));
    const t2 = this.hotellingT2(X);
    const residualScale =
      this.residualEigenvalues.reduce((a, b) => a + b, 0) || 1e-9;
    return spe.map((value, i) =>
      Math.sqrt(value / residualScale + t2[i] / Math.max(1, this.retained)),
    );
  }

  explainedVarianceRatio() {
    const total = this.allEigenvalues.reduce((a, b) => a + b, 0) || 1;
    return this.allEigenvalues.map((v) => v / total);
  }

  toJSON() {
    return {
      type: "PcaDetector",
      contamination: this.contamination,
      nComponents: this.nComponents,
      varianceExplained: this.varianceExplained,
      combineT2: this.combineT2,
      dim: this.dim,
      mean: this.mean,
      components: this.components,
      eigenvalues: this.eigenvalues,
      allEigenvalues: this.allEigenvalues,
      residualEigenvalues: this.residualEigenvalues,
      retained: this.retained,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new PcaDetector(data);
    model.dim = data.dim;
    model.mean = data.mean;
    model.components = data.components;
    model.eigenvalues = data.eigenvalues;
    model.allEigenvalues = data.allEigenvalues;
    model.residualEigenvalues = data.residualEigenvalues;
    model.retained = data.retained;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class RobustPcaDetector extends BaseDetector {
  // Median-centred, MAD-scaled PCA with one reweighting pass that drops
  // the worst reconstruction errors before refitting the subspace.
  constructor(options = {}) {
    super(options);
    this.nComponents = options.nComponents ?? null;
    this.varianceExplained = options.varianceExplained ?? 0.9;
    this.trimFraction = options.trimFraction ?? 0.1;
    this.location = null;
    this.scale = null;
    this.inner = null;
  }

  transform(X) {
    return X.map((row) =>
      row.map((v, j) => (v - this.location[j]) / (this.scale[j] || 1)),
    );
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    this.location = [];
    this.scale = [];
    for (let j = 0; j < dim; j++) {
      const column = X.map((row) => row[j]);
      const center = median(column);
      const deviations = column.map((v) => Math.abs(v - center));
      this.location.push(center);
      this.scale.push(1.4826 * median(deviations) || 1);
    }
    const scaled = this.transform(X);
    const firstPass = new PcaDetector({
      nComponents: this.nComponents,
      varianceExplained: this.varianceExplained,
      contamination: this.contamination,
    }).fit(scaled);
    const errors = firstPass.reconstructionErrors(scaled);
    const order = errors
      .map((error, i) => ({ error, i }))
      .sort((a, b) => a.error - b.error);
    const keep = Math.max(dim + 2, Math.floor(X.length * (1 - this.trimFraction)));
    const keptRows = order.slice(0, keep).map((entry) => scaled[entry.i]);
    this.inner = new PcaDetector({
      nComponents: this.nComponents,
      varianceExplained: this.varianceExplained,
      contamination: this.contamination,
    }).fit(keptRows);
    return this.finishFit(X);
  }

  score(X) {
    if (!this.inner) throw new Error("RobustPcaDetector not fitted");
    this.checkInput(X);
    return this.inner.score(this.transform(X));
  }

  toJSON() {
    return {
      type: "RobustPcaDetector",
      contamination: this.contamination,
      nComponents: this.nComponents,
      varianceExplained: this.varianceExplained,
      trimFraction: this.trimFraction,
      dim: this.dim,
      location: this.location,
      scale: this.scale,
      inner: this.inner ? this.inner.toJSON() : null,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new RobustPcaDetector(data);
    model.dim = data.dim;
    model.location = data.location;
    model.scale = data.scale;
    model.inner = PcaDetector.fromJSON(data.inner);
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export function subspaceAngles(componentsA, componentsB) {
  // Principal angles between two subspaces via singular values of A^T B
  // approximated through eigenvalues of (A^T B)(A^T B)^T.
  const gram = componentsA.map((a) =>
    componentsB.map((b) => dot(a, b)),
  );
  const product = gram.map((row) =>
    gram.map((other) => dot(row, other)),
  );
  const eigen = symmetricEigen(product);
  return eigen.values.map((value) =>
    Math.acos(Math.min(1, Math.sqrt(Math.max(0, value)))),
  );
}

export function centeredGramMatrix(X) {
  const centered = centerData(X);
  return centered.map((row) => centered.map((other) => dot(row, other)));
}

export { matVec };
