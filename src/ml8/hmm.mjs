import { Rng } from './rng.mjs';
import { logSumExp, meanVec, varianceVec } from './linalg.mjs';
export class DiagonalGaussian {
  constructor(mean, variance) {
    if (mean.length !== variance.length) {
      throw new RangeError('gaussian dimension mismatch');
    }
    this.mean = Float64Array.from(mean);
    this.variance = Float64Array.from(variance, (value) => Math.max(value, 1e-6));
    this.dim = mean.length;
  }
  logPdf(x) {
    if (x.length !== this.dim) {
      throw new RangeError('gaussian input dimension mismatch');
    }
    let sum = 0;
    for (let i = 0; i < this.dim; i++) {
      const diff = x[i] - this.mean[i];
      sum += Math.log(2 * Math.PI * this.variance[i]) + (diff * diff) / this.variance[i];
    }
    return -0.5 * sum;
  }
  pdf(x) {
    return Math.exp(this.logPdf(x));
  }
  sample(rng) {
    const out = new Float64Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      out[i] = rng.gaussian(this.mean[i], Math.sqrt(this.variance[i]));
    }
    return out;
  }
  toJSON() {
    return { mean: Array.from(this.mean), variance: Array.from(this.variance) };
  }
  static fromJSON(data) {
    return new DiagonalGaussian(data.mean, data.variance);
  }
}
export class GaussianMixture {
  constructor(components, weights) {
    if (components.length !== weights.length || components.length === 0) {
      throw new RangeError('mixture component/weight mismatch');
    }
    this.components = components;
    const total = weights.reduce((acc, value) => acc + value, 0);
    this.weights = Float64Array.from(weights, (value) => value / total);
    this.dim = components[0].dim;
  }
  static initialize(data, numComponents, rng = new Rng(11)) {
    if (data.length === 0) {
      throw new RangeError('cannot initialize mixture from empty data');
    }
    const dim = data[0].length;
    const globalMean = meanVec(data);
    const globalVar = varianceVec(data, globalMean);
    const components = [];
    const centers = kMeans(data, numComponents, rng, 20);
    for (let k = 0; k < numComponents; k++) {
      const mean = centers[k] ?? globalMean;
      const variance = Float64Array.from(globalVar, (value) => Math.max(value, 1e-3));
      if (mean.length !== dim) {
        throw new RangeError('center dimension mismatch');
      }
      components.push(new DiagonalGaussian(mean, variance));
    }
    const weights = new Array(numComponents).fill(1 / numComponents);
    return new GaussianMixture(components, weights);
  }
  componentLogPdfs(x) {
    return this.components.map((component, k) => Math.log(Math.max(this.weights[k], 1e-12)) + component.logPdf(x));
  }
  logPdf(x) {
    return logSumExp(this.componentLogPdfs(x));
  }
  responsibilities(x) {
    const logs = this.componentLogPdfs(x);
    const total = logSumExp(logs);
    return Float64Array.from(logs, (value) => Math.exp(value - total));
  }
  fit(data, options = {}) {
    const iterations = options.iterations ?? 30;
    const varianceFloor = options.varianceFloor ?? 1e-4;
    const history = [];
    for (let iteration = 0; iteration < iterations; iteration++) {
      const counts = new Float64Array(this.components.length);
      const sums = this.components.map(() => new Float64Array(this.dim));
      let logLikelihood = 0;
      const allResponsibilities = [];
      for (const x of data) {
        logLikelihood += this.logPdf(x);
        const gamma = this.responsibilities(x);
        allResponsibilities.push(gamma);
        for (let k = 0; k < this.components.length; k++) {
          counts[k] += gamma[k];
          for (let d = 0; d < this.dim; d++) {
            sums[k][d] += gamma[k] * x[d];
          }
        }
      }
      history.push(logLikelihood / Math.max(data.length, 1));
      for (let k = 0; k < this.components.length; k++) {
        if (counts[k] < 1e-9) {
          continue;
        }
        const mean = new Float64Array(this.dim);
        for (let d = 0; d < this.dim; d++) {
          mean[d] = sums[k][d] / counts[k];
        }
        const variance = new Float64Array(this.dim);
        for (let i = 0; i < data.length; i++) {
          const gamma = allResponsibilities[i][k];
          for (let d = 0; d < this.dim; d++) {
            const diff = data[i][d] - mean[d];
            variance[d] += gamma * diff * diff;
          }
        }
        for (let d = 0; d < this.dim; d++) {
          variance[d] = Math.max(variance[d] / counts[k], varianceFloor);
        }
        this.components[k] = new DiagonalGaussian(mean, variance);
        this.weights[k] = counts[k] / data.length;
      }
    }
    return history;
  }
  sample(rng) {
    const component = rng.weightedChoice(this.components, Array.from(this.weights));
    return component.sample(rng);
  }
  toJSON() {
    return {
      weights: Array.from(this.weights),
      components: this.components.map((component) => component.toJSON()),
    };
  }
  static fromJSON(data) {
    return new GaussianMixture(data.components.map((item) => DiagonalGaussian.fromJSON(item)), data.weights);
  }
}
export function kMeans(data, k, rng = new Rng(3), iterations = 50) {
  if (data.length === 0 || k <= 0) {
    throw new RangeError('kMeans requires data and positive k');
  }
  const dim = data[0].length;
  const centers = [Float64Array.from(rng.choice(data))];
  while (centers.length < Math.min(k, data.length)) {
    const distances = data.map((point) => {
      let best = Infinity;
      for (const center of centers) {
        let sum = 0;
        for (let d = 0; d < dim; d++) {
          const diff = point[d] - center[d];
          sum += diff * diff;
        }
        best = Math.min(best, sum);
      }
      return best;
    });
    const total = distances.reduce((acc, value) => acc + value, 0);
    if (total === 0) {
      centers.push(Float64Array.from(rng.choice(data)));
    } else {
      centers.push(Float64Array.from(rng.weightedChoice(data, distances)));
    }
  }
  while (centers.length < k) {
    centers.push(Float64Array.from(centers[centers.length - 1]));
  }
  let assignments = new Array(data.length).fill(0);
  for (let iteration = 0; iteration < iterations; iteration++) {
    let changed = false;
    for (let i = 0; i < data.length; i++) {
      let bestIndex = 0;
      let bestDistance = Infinity;
      for (let c = 0; c < k; c++) {
        let sum = 0;
        for (let d = 0; d < dim; d++) {
          const diff = data[i][d] - centers[c][d];
          sum += diff * diff;
        }
        if (sum < bestDistance) {
          bestDistance = sum;
          bestIndex = c;
        }
      }
      if (assignments[i] !== bestIndex) {
        changed = true;
        assignments[i] = bestIndex;
      }
    }
    const sums = centers.map(() => new Float64Array(dim));
    const counts = new Float64Array(k);
    for (let i = 0; i < data.length; i++) {
      counts[assignments[i]]++;
      for (let d = 0; d < dim; d++) {
        sums[assignments[i]][d] += data[i][d];
      }
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) {
        centers[c] = Float64Array.from(rng.choice(data));
        continue;
      }
      for (let d = 0; d < dim; d++) {
        centers[c][d] = sums[c][d] / counts[c];
      }
    }
    if (!changed && iteration > 0) {
      break;
    }
  }
  return centers;
}
export class HmmGmm {
  constructor(options) {
    this.numStates = options.numStates;
    this.stateNames = options.stateNames ?? Array.from({ length: this.numStates }, (_, i) => `s${i}`);
    this.initial = Float64Array.from(options.initial ?? this.defaultInitial());
    this.transition = options.transition
      ? options.transition.map((row) => Float64Array.from(row))
      : this.defaultTransition(options.selfLoop ?? 0.7);
    this.emissions = options.emissions ?? null;
    this.normalizeProbabilities();
  }
  defaultInitial() {
    const initial = new Float64Array(this.numStates);
    initial[0] = 1;
    return initial;
  }
  defaultTransition(selfLoop) {
    const transition = [];
    for (let i = 0; i < this.numStates; i++) {
      const row = new Float64Array(this.numStates);
      row[i] = selfLoop;
      if (i + 1 < this.numStates) {
        row[i + 1] = 1 - selfLoop;
      } else {
        row[i] = 1;
      }
      transition.push(row);
    }
    return transition;
  }
  normalizeProbabilities() {
    let initialSum = 0;
    for (const value of this.initial) {
      initialSum += value;
    }
    for (let i = 0; i < this.initial.length; i++) {
      this.initial[i] /= initialSum;
    }
    for (const row of this.transition) {
      let sum = 0;
      for (const value of row) {
        sum += value;
      }
      if (sum <= 0) {
        row.fill(1 / row.length);
        continue;
      }
      for (let i = 0; i < row.length; i++) {
        row[i] /= sum;
      }
    }
  }
  logInitial() {
    return Float64Array.from(this.initial, (value) => Math.log(Math.max(value, 1e-12)));
  }
  logTransition() {
    return this.transition.map((row) => Float64Array.from(row, (value) => Math.log(Math.max(value, 1e-12))));
  }
  emissionLogProbs(observations) {
    if (this.emissions === null) {
      throw new Error('HMM emissions are not initialized');
    }
    return observations.map((x) => {
      const row = new Float64Array(this.numStates);
      for (let s = 0; s < this.numStates; s++) {
        row[s] = this.emissions[s].logPdf(x);
      }
      return row;
    });
  }
  forward(observations) {
    const emission = this.emissionLogProbs(observations);
    return this.forwardFromEmissions(emission);
  }
  forwardFromEmissions(emission) {
    const timeSteps = emission.length;
    const logInitial = this.logInitial();
    const logTransition = this.logTransition();
    const alpha = [];
    for (let t = 0; t < timeSteps; t++) {
      alpha.push(new Float64Array(this.numStates).fill(-Infinity));
    }
    if (timeSteps === 0) {
      return { alpha, logLikelihood: 0, emission };
    }
    for (let s = 0; s < this.numStates; s++) {
      alpha[0][s] = logInitial[s] + emission[0][s];
    }
    for (let t = 1; t < timeSteps; t++) {
      for (let s = 0; s < this.numStates; s++) {
        const candidates = [];
        for (let previous = 0; previous < this.numStates; previous++) {
          candidates.push(alpha[t - 1][previous] + logTransition[previous][s]);
        }
        alpha[t][s] = logSumExp(candidates) + emission[t][s];
      }
    }
    return { alpha, logLikelihood: logSumExp(Array.from(alpha[timeSteps - 1])), emission };
  }
  backwardFromEmissions(emission) {
    const timeSteps = emission.length;
    const logTransition = this.logTransition();
    const beta = [];
    for (let t = 0; t < timeSteps; t++) {
      beta.push(new Float64Array(this.numStates).fill(0));
    }
    for (let t = timeSteps - 2; t >= 0; t--) {
      for (let s = 0; s < this.numStates; s++) {
        const candidates = [];
        for (let next = 0; next < this.numStates; next++) {
          candidates.push(logTransition[s][next] + emission[t + 1][next] + beta[t + 1][next]);
        }
        beta[t][s] = logSumExp(candidates);
      }
    }
    return beta;
  }
  posteriors(observations) {
    const emission = this.emissionLogProbs(observations);
    const forward = this.forwardFromEmissions(emission);
    const beta = this.backwardFromEmissions(emission);
    const gamma = [];
    for (let t = 0; t < observations.length; t++) {
      const row = new Float64Array(this.numStates);
      for (let s = 0; s < this.numStates; s++) {
        row[s] = Math.exp(forward.alpha[t][s] + beta[t][s] - forward.logLikelihood);
      }
      gamma.push(row);
    }
    return { gamma, logLikelihood: forward.logLikelihood, alpha: forward.alpha, beta, emission };
  }
  viterbi(observations) {
    const emission = this.emissionLogProbs(observations);
    return this.viterbiFromEmissions(emission);
  }
  viterbiFromEmissions(emission) {
    const timeSteps = emission.length;
    const logInitial = this.logInitial();
    const logTransition = this.logTransition();
    const scores = [];
    const backpointers = [];
    for (let t = 0; t < timeSteps; t++) {
      scores.push(new Float64Array(this.numStates).fill(-Infinity));
      backpointers.push(new Int32Array(this.numStates).fill(-1));
    }
    if (timeSteps === 0) {
      return { path: [], score: 0, stateNames: [] };
    }
    for (let s = 0; s < this.numStates; s++) {
      scores[0][s] = logInitial[s] + emission[0][s];
    }
    for (let t = 1; t < timeSteps; t++) {
      for (let s = 0; s < this.numStates; s++) {
        let bestPrevious = 0;
        let bestScore = -Infinity;
        for (let previous = 0; previous < this.numStates; previous++) {
          const candidate = scores[t - 1][previous] + logTransition[previous][s];
          if (candidate > bestScore) {
            bestScore = candidate;
            bestPrevious = previous;
          }
        }
        scores[t][s] = bestScore + emission[t][s];
        backpointers[t][s] = bestPrevious;
      }
    }
    let state = 0;
    for (let s = 1; s < this.numStates; s++) {
      if (scores[timeSteps - 1][s] > scores[timeSteps - 1][state]) {
        state = s;
      }
    }
    const score = scores[timeSteps - 1][state];
    const path = new Array(timeSteps);
    for (let t = timeSteps - 1; t >= 0; t--) {
      path[t] = state;
      state = backpointers[t][state];
    }
    return { path, score, stateNames: path.map((s) => this.stateNames[s]) };
  }
  initializeEmissions(observations, numComponents = 1, rng = new Rng(17)) {
    if (observations.length === 0) {
      throw new RangeError('cannot initialize emissions from empty data');
    }
    const dim = observations[0].length;
    const chunkSize = Math.max(1, Math.floor(observations.length / this.numStates));
    this.emissions = [];
    for (let s = 0; s < this.numStates; s++) {
      const start = Math.min(s * chunkSize, observations.length - 1);
      const end = s === this.numStates - 1 ? observations.length : Math.min(observations.length, start + chunkSize);
      const slice = observations.slice(start, Math.max(end, start + 1));
      if (numComponents === 1) {
        const mean = meanVec(slice);
        const variance = varianceVec(slice, mean);
        const floored = Float64Array.from(variance, (value) => Math.max(value, 1e-3));
        this.emissions.push(new GaussianMixture([new DiagonalGaussian(mean, floored)], [1]));
      } else {
        this.emissions.push(GaussianMixture.initialize(slice, numComponents, rng));
      }
      if (this.emissions[s].dim !== dim) {
        throw new RangeError('emission dimension mismatch');
      }
    }
    return this;
  }
  baumWelch(sequences, options = {}) {
    const iterations = options.iterations ?? 20;
    const varianceFloor = options.varianceFloor ?? 1e-4;
    const history = [];
    if (this.emissions === null) {
      const all = sequences.flat();
      this.initializeEmissions(all, options.numComponents ?? 1, options.rng ?? new Rng(23));
    }
    const dim = this.emissions[0].dim;
    for (let iteration = 0; iteration < iterations; iteration++) {
      const initialCounts = new Float64Array(this.numStates);
      const transitionCounts = [];
      for (let i = 0; i < this.numStates; i++) {
        transitionCounts.push(new Float64Array(this.numStates));
      }
      const stateCounts = new Float64Array(this.numStates);
      const componentCounts = this.emissions.map((mixture) => new Float64Array(mixture.components.length));
      const componentSums = this.emissions.map((mixture) =>
        mixture.components.map(() => new Float64Array(dim)));
      const stored = [];
      let totalLogLikelihood = 0;
      let totalFrames = 0;
      for (const observations of sequences) {
        const emission = this.emissionLogProbs(observations);
        const forward = this.forwardFromEmissions(emission);
        const beta = this.backwardFromEmissions(emission);
        totalLogLikelihood += forward.logLikelihood;
        totalFrames += observations.length;
        const gamma = [];
        for (let t = 0; t < observations.length; t++) {
          const row = new Float64Array(this.numStates);
          for (let s = 0; s < this.numStates; s++) {
            row[s] = Math.exp(forward.alpha[t][s] + beta[t][s] - forward.logLikelihood);
            stateCounts[s] += row[s];
          }
          gamma.push(row);
          for (let s = 0; s < this.numStates; s++) {
            const mixture = this.emissions[s];
            const responsibilities = mixture.responsibilities(observations[t]);
            for (let k = 0; k < mixture.components.length; k++) {
              const weight = row[s] * responsibilities[k];
              componentCounts[s][k] += weight;
              for (let d = 0; d < dim; d++) {
                componentSums[s][k][d] += weight * observations[t][d];
              }
            }
          }
        }
        if (observations.length > 0) {
          for (let s = 0; s < this.numStates; s++) {
            initialCounts[s] += gamma[0][s];
          }
        }
        const logTransition = this.logTransition();
        for (let t = 0; t + 1 < observations.length; t++) {
          for (let i = 0; i < this.numStates; i++) {
            for (let j = 0; j < this.numStates; j++) {
              const logXi = forward.alpha[t][i]
                + logTransition[i][j]
                + emission[t + 1][j]
                + beta[t + 1][j]
                - forward.logLikelihood;
              transitionCounts[i][j] += Math.exp(logXi);
            }
          }
        }
        stored.push({ observations, gamma });
      }
      history.push(totalFrames > 0 ? totalLogLikelihood / totalFrames : 0);
      for (let s = 0; s < this.numStates; s++) {
        this.initial[s] = (initialCounts[s] + 1e-6) / (sequences.length + this.numStates * 1e-6);
      }
      for (let i = 0; i < this.numStates; i++) {
        for (let j = 0; j < this.numStates; j++) {
          this.transition[i][j] = transitionCounts[i][j] + 1e-6;
        }
      }
      const newMeans = this.emissions.map((mixture, s) =>
        mixture.components.map((component, k) => {
          if (componentCounts[s][k] < 1e-9) {
            return Float64Array.from(component.mean);
          }
          const mean = new Float64Array(dim);
          for (let d = 0; d < dim; d++) {
            mean[d] = componentSums[s][k][d] / componentCounts[s][k];
          }
          return mean;
        }));
      const componentVarianceSums = this.emissions.map((mixture) =>
        mixture.components.map(() => new Float64Array(dim)));
      for (const item of stored) {
        for (let t = 0; t < item.observations.length; t++) {
          for (let s = 0; s < this.numStates; s++) {
            const mixture = this.emissions[s];
            const responsibilities = mixture.responsibilities(item.observations[t]);
            for (let k = 0; k < mixture.components.length; k++) {
              const weight = item.gamma[t][s] * responsibilities[k];
              for (let d = 0; d < dim; d++) {
                const diff = item.observations[t][d] - newMeans[s][k][d];
                componentVarianceSums[s][k][d] += weight * diff * diff;
              }
            }
          }
        }
      }
      for (let s = 0; s < this.numStates; s++) {
        const mixture = this.emissions[s];
        const newComponents = [];
        const newWeights = [];
        for (let k = 0; k < mixture.components.length; k++) {
          const variance = new Float64Array(dim);
          for (let d = 0; d < dim; d++) {
            if (componentCounts[s][k] < 1e-9) {
              variance[d] = mixture.components[k].variance[d];
            } else {
              variance[d] = Math.max(componentVarianceSums[s][k][d] / componentCounts[s][k], varianceFloor);
            }
          }
          newComponents.push(new DiagonalGaussian(newMeans[s][k], variance));
          newWeights.push(stateCounts[s] > 0 ? componentCounts[s][k] / stateCounts[s] : 1 / mixture.components.length);
        }
        this.emissions[s] = new GaussianMixture(newComponents, newWeights);
      }
      this.normalizeProbabilities();
    }
    return history;
  }
  sampleSequence(length, rng = new Rng(31)) {
    const observations = [];
    const path = [];
    let state = rng.weightedChoice(
      Array.from({ length: this.numStates }, (_, i) => i),
      Array.from(this.initial),
    );
    for (let t = 0; t < length; t++) {
      path.push(state);
      observations.push(this.emissions[state].sample(rng));
      state = rng.weightedChoice(
        Array.from({ length: this.numStates }, (_, i) => i),
        Array.from(this.transition[state]),
      );
    }
    return { observations, path };
  }
  toJSON() {
    return {
      numStates: this.numStates,
      stateNames: this.stateNames,
      initial: Array.from(this.initial),
      transition: this.transition.map((row) => Array.from(row)),
      emissions: this.emissions === null ? null : this.emissions.map((mixture) => mixture.toJSON()),
    };
  }
  static fromJSON(data) {
    const hmm = new HmmGmm(data);
    if (data.emissions !== null) {
      hmm.emissions = data.emissions.map((mixture) => GaussianMixture.fromJSON(mixture));
    }
    return hmm;
  }
}
export class PhoneHmmSet {
  constructor(phones, statesPerPhone = 3) {
    this.phones = [...phones];
    this.statesPerPhone = statesPerPhone;
    this.models = new Map();
    for (const phone of phones) {
      const names = [];
      for (let i = 0; i < statesPerPhone; i++) {
        names.push(`${phone}_${i}`);
      }
      this.models.set(phone, new HmmGmm({ numStates: statesPerPhone, stateNames: names }));
    }
  }
  buildUtteranceHmm(phoneSequence) {
    const totalStates = phoneSequence.length * this.statesPerPhone;
    const stateNames = [];
    for (const phone of phoneSequence) {
      for (let i = 0; i < this.statesPerPhone; i++) {
        stateNames.push(`${phone}_${i}`);
      }
    }
    const transition = [];
    for (let i = 0; i < totalStates; i++) {
      transition.push(new Float64Array(totalStates));
    }
    const emissions = [];
    for (let p = 0; p < phoneSequence.length; p++) {
      const model = this.models.get(phoneSequence[p]);
      if (!model) {
        throw new RangeError(`unknown phone: ${phoneSequence[p]}`);
      }
      for (let i = 0; i < this.statesPerPhone; i++) {
        emissions.push(model.emissions[i]);
        const globalIndex = p * this.statesPerPhone + i;
        for (let j = 0; j < this.statesPerPhone; j++) {
          transition[globalIndex][p * this.statesPerPhone + j] = model.transition[i][j];
        }
        if (i === this.statesPerPhone - 1 && p + 1 < phoneSequence.length) {
          const exitProb = Math.max(0.05, 1 - model.transition[i][i]);
          transition[globalIndex][(p + 1) * this.statesPerPhone] += exitProb;
          transition[globalIndex][globalIndex] = Math.max(0.01, model.transition[i][i] - exitProb / 2);
        }
      }
    }
    const initial = new Float64Array(totalStates);
    initial[0] = 1;
    return new HmmGmm({ numStates: totalStates, stateNames, initial, transition, emissions });
  }
  align(phoneSequence, observations) {
    const hmm = this.buildUtteranceHmm(phoneSequence);
    const result = hmm.viterbi(observations);
    const segments = [];
    let currentPhoneIndex = 0;
    let startFrame = 0;
    for (let t = 1; t <= result.path.length; t++) {
      const phoneIndex = t < result.path.length ? Math.floor(result.path[t] / this.statesPerPhone) : phoneSequence.length;
      if (phoneIndex !== currentPhoneIndex) {
        segments.push({
          phone: phoneSequence[currentPhoneIndex],
          startFrame,
          endFrame: t,
        });
        currentPhoneIndex = phoneIndex;
        startFrame = t;
      }
    }
    return { ...result, segments };
  }
}
