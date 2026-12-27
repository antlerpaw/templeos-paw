import { createRNG } from "./rng.mjs";
import { choleskyWithJitter, cloneMatrix, identity, invertMatrix, logDeterminantSPD, logSumExp, matVec, softmax, validateDataset, zeros } from "./linalg.mjs";
import { KMeans, assignToCenters } from "./kmeans.mjs";
import { sampleMultivariateNormal } from "./generators.mjs";
export class GaussianMixture {
  constructor(options = {}) {
    this.k = options.k ?? options.nComponents ?? 3;
    this.covarianceType = options.covarianceType ?? "full";
    this.maxIter = options.maxIter ?? 200;
    this.tol = options.tol ?? 1e-6;
    this.regCovar = options.regCovar ?? 1e-6;
    this.seed = options.seed ?? 42;
    this.nInit = options.nInit ?? 2;
    this.initParams = options.initParams ?? "kmeans";
    this.weightConcentrationPrior = options.weightConcentrationPrior ?? 0;
    this.meanPriorStrength = options.meanPriorStrength ?? 0;
    if (!["full", "tied", "diag", "spherical"].includes(this.covarianceType)) throw new RangeError(`unknown covarianceType ${this.covarianceType}`);
  }
  fit(data) {
    validateDataset(data);
    if (this.k < 1 || this.k > data.length) throw new RangeError("k out of range");
    const rng = createRNG(this.seed);
    let best = null;
    for (let run = 0; run < this.nInit; run++) {
      const result = this.runEM(data, rng.fork(`gmm-${run}`));
      if (!best || result.lowerBound > best.lowerBound) best = result;
    }
    this.weights_ = best.weights;
    this.means_ = best.means;
    this.covariances_ = best.covariances;
    this.lowerBound_ = best.lowerBound;
    this.history_ = best.history;
    this.nIter_ = best.history.length;
    this.converged_ = best.converged;
    const responsibilities = this.predictProba(data);
    this.responsibilities_ = responsibilities;
    this.labels_ = responsibilities.map((row) => row.indexOf(Math.max(...row)));
    return this;
  }
  runEM(data, rng) {
    const initialized = this.initialize(data, rng);
    let weights = initialized.weights;
    let means = initialized.means;
    let covariances = initialized.covariances;
    const history = [];
    let previous = -Infinity;
    let converged = false;
    for (let iteration = 0; iteration < this.maxIter; iteration++) {
      const logResponsibilities = this.logResponsibilities(data, weights, means, covariances);
      const logLikelihood = logResponsibilities.reduce((sum, row) => sum + logSumExp(row), 0) / data.length;
      history.push({ iteration, logLikelihood });
      if (Math.abs(logLikelihood - previous) < this.tol && iteration > 0) {
        converged = true;
        previous = logLikelihood;
        break;
      }
      previous = logLikelihood;
      const responsibilities = logResponsibilities.map((row) => softmax(row));
      const updated = this.mStep(data, responsibilities, means);
      weights = updated.weights;
      means = updated.means;
      covariances = updated.covariances;
    }
    const finalLog = this.logResponsibilities(data, weights, means, covariances);
    const lowerBound = finalLog.reduce((sum, row) => sum + logSumExp(row), 0) / data.length;
    return { weights, means, covariances, history, lowerBound, converged };
  }
  initialize(data, rng) {
    const dimension = data[0].length;
    let labels;
    let means;
    if (this.initParams === "random") {
      means = rng.sample(data.map((_, index) => index), this.k).map((index) => [...data[index]]);
      labels = assignToCenters(data, means).labels;
    } else {
      const model = new KMeans({ k: this.k, seed: rng.seed, nInit: 2 }).fit(data);
      labels = model.labels_;
      means = model.clusterCenters_.map((row) => [...row]);
    }
    const responsibilities = data.map((_, index) => {
      const row = new Array(this.k).fill(0.01 / Math.max(1, this.k - 1));
      row[labels[index]] = 0.99;
      if (this.k === 1) row[0] = 1;
      return row;
    });
    const updated = this.mStep(data, responsibilities, means);
    if (updated.covariances.length === 0) updated.covariances = means.map(() => identity(dimension));
    return updated;
  }
  mStep(data, responsibilities, previousMeans) {
    const n = data.length;
    const dimension = data[0].length;
    const nk = new Array(this.k).fill(0);
    responsibilities.forEach((row) => row.forEach((value, component) => {
      nk[component] += value;
    }));
    const weights = nk.map((value) => (value + this.weightConcentrationPrior) / (n + this.weightConcentrationPrior * this.k));
    const means = previousMeans.map((previousMean, component) => {
      if (nk[component] < 1e-10) return [...previousMean];
      return previousMean.map((priorValue, j) => {
        const weighted = data.reduce((sum, row, index) => sum + responsibilities[index][component] * row[j], 0);
        return (weighted + this.meanPriorStrength * priorValue) / (nk[component] + this.meanPriorStrength);
      });
    });
    const covariances = this.estimateCovariances(data, responsibilities, means, nk, dimension);
    return { weights, means, covariances };
  }
  estimateCovariances(data, responsibilities, means, nk, dimension) {
    if (this.covarianceType === "spherical") {
      return means.map((mean, component) => {
        let total = 0;
        data.forEach((row, index) => {
          const squared = row.reduce((sum, value, j) => sum + (value - mean[j]) ** 2, 0);
          total += responsibilities[index][component] * squared;
        });
        const variance = total / Math.max(nk[component], 1e-10) / dimension + this.regCovar;
        return variance;
      });
    }
    if (this.covarianceType === "diag") {
      return means.map((mean, component) => mean.map((center, j) => {
        let total = 0;
        data.forEach((row, index) => {
          total += responsibilities[index][component] * (row[j] - center) ** 2;
        });
        return total / Math.max(nk[component], 1e-10) + this.regCovar;
      }));
    }
    const full = means.map((mean, component) => {
      const matrix = zeros(dimension, dimension);
      data.forEach((row, index) => {
        const weight = responsibilities[index][component];
        if (weight < 1e-14) return;
        for (let i = 0; i < dimension; i++) {
          for (let j = 0; j < dimension; j++) matrix[i][j] += weight * (row[i] - mean[i]) * (row[j] - mean[j]);
        }
      });
      for (let i = 0; i < dimension; i++) {
        for (let j = 0; j < dimension; j++) matrix[i][j] /= Math.max(nk[component], 1e-10);
        matrix[i][i] += this.regCovar;
      }
      return matrix;
    });
    if (this.covarianceType === "tied") {
      const tied = zeros(dimension, dimension);
      full.forEach((matrix, component) => {
        for (let i = 0; i < dimension; i++) {
          for (let j = 0; j < dimension; j++) tied[i][j] += matrix[i][j] * nk[component] / data.length;
        }
      });
      return tied;
    }
    return full;
  }
  covarianceFor(component, covariances = this.covariances_) {
    if (this.covarianceType === "tied") return covariances;
    return covariances[component];
  }
  logGaussian(data, component, means = this.means_, covariances = this.covariances_) {
    const mean = means[component];
    const dimension = mean.length;
    const covariance = this.covarianceFor(component, covariances);
    if (this.covarianceType === "spherical") {
      const variance = covariance;
      const constant = -0.5 * dimension * Math.log(2 * Math.PI * variance);
      return data.map((row) => {
        const squared = row.reduce((sum, value, j) => sum + (value - mean[j]) ** 2, 0);
        return constant - squared / (2 * variance);
      });
    }
    if (this.covarianceType === "diag") {
      const constant = -0.5 * covariance.reduce((sum, variance) => sum + Math.log(2 * Math.PI * variance), 0);
      return data.map((row) => constant - 0.5 * row.reduce((sum, value, j) => sum + ((value - mean[j]) ** 2) / covariance[j], 0));
    }
    const precision = invertMatrix(covariance);
    const logDet = logDeterminantSPD(covariance);
    const constant = -0.5 * (dimension * Math.log(2 * Math.PI) + logDet);
    return data.map((row) => {
      const diff = row.map((value, j) => value - mean[j]);
      const transformed = matVec(precision, diff);
      const quadratic = diff.reduce((sum, value, j) => sum + value * transformed[j], 0);
      return constant - 0.5 * quadratic;
    });
  }
  logResponsibilities(data, weights = this.weights_, means = this.means_, covariances = this.covariances_) {
    const columns = means.map((_, component) => {
      const logProbabilities = this.logGaussian(data, component, means, covariances);
      const logWeight = Math.log(Math.max(weights[component], 1e-300));
      return logProbabilities.map((value) => value + logWeight);
    });
    return data.map((_, index) => columns.map((column) => column[index]));
  }
  predictProba(data) {
    this.assertFitted();
    return this.logResponsibilities(data).map((row) => softmax(row));
  }
  predict(data) {
    return this.predictProba(data).map((row) => row.indexOf(Math.max(...row)));
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
  scoreSamples(data) {
    this.assertFitted();
    return this.logResponsibilities(data).map((row) => logSumExp(row));
  }
  score(data) {
    const scores = this.scoreSamples(data);
    return scores.reduce((a, b) => a + b, 0) / scores.length;
  }
  nParameters(dimension) {
    const meanParams = this.k * dimension;
    const weightParams = this.k - 1;
    let covarianceParams;
    if (this.covarianceType === "full") covarianceParams = this.k * dimension * (dimension + 1) / 2;
    else if (this.covarianceType === "tied") covarianceParams = dimension * (dimension + 1) / 2;
    else if (this.covarianceType === "diag") covarianceParams = this.k * dimension;
    else covarianceParams = this.k;
    return meanParams + weightParams + covarianceParams;
  }
  bic(data) {
    const logLikelihood = this.score(data) * data.length;
    return this.nParameters(data[0].length) * Math.log(data.length) - 2 * logLikelihood;
  }
  aic(data) {
    const logLikelihood = this.score(data) * data.length;
    return 2 * this.nParameters(data[0].length) - 2 * logLikelihood;
  }
  sample(nSamples, seed = 123) {
    this.assertFitted();
    const rng = createRNG(seed);
    const data = [];
    const labels = [];
    for (let i = 0; i < nSamples; i++) {
      const component = rng.weightedIndex(this.weights_);
      labels.push(component);
      data.push(this.sampleComponent(rng, component));
    }
    return { data, labels };
  }
  sampleComponent(rng, component) {
    const mean = this.means_[component];
    const covariance = this.covarianceFor(component);
    if (this.covarianceType === "spherical") return mean.map((value) => value + rng.gaussian(0, Math.sqrt(covariance)));
    if (this.covarianceType === "diag") return mean.map((value, j) => value + rng.gaussian(0, Math.sqrt(covariance[j])));
    return sampleMultivariateNormal(rng, mean, covariance);
  }
  uncertainty(data) {
    return this.predictProba(data).map((row) => 1 - Math.max(...row));
  }
  assertFitted() {
    if (!this.means_) throw new Error("GaussianMixture is not fitted");
  }
  checkpoint() {
    return {
      type: "GaussianMixture",
      version: 1,
      params: { k: this.k, covarianceType: this.covarianceType, regCovar: this.regCovar, seed: this.seed, maxIter: this.maxIter, tol: this.tol },
      weights: this.weights_,
      means: this.means_,
      covariances: this.covariances_,
      labels: this.labels_,
      lowerBound: this.lowerBound_,
      history: this.history_,
      converged: this.converged_,
    };
  }
  toJSON() {
    return this.checkpoint();
  }
  static fromCheckpoint(checkpoint) {
    const model = new GaussianMixture(checkpoint.params);
    model.weights_ = [...checkpoint.weights];
    model.means_ = checkpoint.means.map((row) => [...row]);
    model.covariances_ = JSON.parse(JSON.stringify(checkpoint.covariances));
    model.labels_ = checkpoint.labels;
    model.lowerBound_ = checkpoint.lowerBound;
    model.history_ = checkpoint.history ?? [];
    model.converged_ = checkpoint.converged;
    return model;
  }
}
export class BayesianGaussianMixture extends GaussianMixture {
  constructor(options = {}) {
    super({
      ...options,
      weightConcentrationPrior: options.weightConcentrationPrior ?? 1,
      meanPriorStrength: options.meanPriorStrength ?? 0.1,
      regCovar: options.regCovar ?? 1e-5,
    });
    this.weightConcentrationPriorType = options.weightConcentrationPriorType ?? "dirichlet";
  }
  effectiveComponents(threshold = 0.01) {
    this.assertFitted();
    return this.weights_.filter((weight) => weight >= threshold).length;
  }
  prunedWeights(threshold = 0.01) {
    this.assertFitted();
    const kept = this.weights_.map((weight, index) => ({ weight, index })).filter((entry) => entry.weight >= threshold);
    const total = kept.reduce((sum, entry) => sum + entry.weight, 0);
    return kept.map((entry) => ({ component: entry.index, weight: entry.weight / total }));
  }
}
export function selectGMMByBIC(data, options = {}) {
  const ks = options.ks ?? [1, 2, 3, 4, 5, 6];
  const covarianceTypes = options.covarianceTypes ?? ["full", "diag", "spherical", "tied"];
  const results = [];
  for (const covarianceType of covarianceTypes) {
    for (const k of ks) {
      const model = new GaussianMixture({ k, covarianceType, seed: options.seed ?? 42, nInit: options.nInit ?? 1, maxIter: options.maxIter ?? 150 }).fit(data);
      results.push({ k, covarianceType, bic: model.bic(data), aic: model.aic(data), logLikelihood: model.score(data), model });
    }
  }
  results.sort((a, b) => a.bic - b.bic);
  return { best: results[0], results };
}
export function gaussianLogPdf(point, mean, covariance) {
  const dimension = mean.length;
  const precision = invertMatrix(covariance);
  const diff = point.map((value, j) => value - mean[j]);
  const transformed = matVec(precision, diff);
  const quadratic = diff.reduce((sum, value, j) => sum + value * transformed[j], 0);
  return -0.5 * (dimension * Math.log(2 * Math.PI) + logDeterminantSPD(covariance) + quadratic);
}
export function regularizeCovariance(covariance, reg = 1e-6) {
  const copy = cloneMatrix(covariance);
  for (let i = 0; i < copy.length; i++) copy[i][i] += reg;
  choleskyWithJitter(copy);
  return copy;
}
