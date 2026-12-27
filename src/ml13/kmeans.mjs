import { createRNG } from "./rng.mjs";
import { distanceFunction, euclidean, normalizeRows, normalizeVector, squaredEuclidean, validateDataset } from "./linalg.mjs";
import { inertia } from "./metrics.mjs";
export function assignToCenters(data, centers, metric = "euclidean") {
  const distance = distanceFunction(metric);
  const labels = new Array(data.length);
  const distances = new Array(data.length);
  data.forEach((row, index) => {
    let best = 0;
    let bestDistance = Infinity;
    centers.forEach((center, centerIndex) => {
      const value = distance(row, center);
      if (value < bestDistance) {
        bestDistance = value;
        best = centerIndex;
      }
    });
    labels[index] = best;
    distances[index] = bestDistance;
  });
  return { labels, distances };
}
export function kmeansPlusPlusInit(data, k, rng, options = {}) {
  validateDataset(data);
  assertK(k, data.length);
  const localTrials = options.localTrials ?? Math.max(2, Math.round(2 + Math.log(k)));
  const centers = [[...data[rng.randint(0, data.length)]]];
  const closest = data.map((row) => squaredEuclidean(row, centers[0]));
  while (centers.length < k) {
    const total = closest.reduce((a, b) => a + b, 0);
    if (total === 0) {
      centers.push([...data[rng.randint(0, data.length)]]);
      continue;
    }
    let bestCandidate = null;
    let bestPotential = Infinity;
    for (let trial = 0; trial < localTrials; trial++) {
      let target = rng.next() * total;
      let candidateIndex = data.length - 1;
      for (let i = 0; i < data.length; i++) {
        target -= closest[i];
        if (target <= 0) {
          candidateIndex = i;
          break;
        }
      }
      let potential = 0;
      for (let i = 0; i < data.length; i++) potential += Math.min(closest[i], squaredEuclidean(data[i], data[candidateIndex]));
      if (potential < bestPotential) {
        bestPotential = potential;
        bestCandidate = candidateIndex;
      }
    }
    centers.push([...data[bestCandidate]]);
    for (let i = 0; i < data.length; i++) closest[i] = Math.min(closest[i], squaredEuclidean(data[i], centers[centers.length - 1]));
  }
  return centers;
}
export function randomInit(data, k, rng) {
  assertK(k, data.length);
  return rng.sample(data.map((_, index) => index), k).map((index) => [...data[index]]);
}
export function farthestPointInit(data, k, rng) {
  assertK(k, data.length);
  const centers = [[...data[rng.randint(0, data.length)]]];
  const closest = data.map((row) => squaredEuclidean(row, centers[0]));
  while (centers.length < k) {
    let farthest = 0;
    for (let i = 1; i < data.length; i++) if (closest[i] > closest[farthest]) farthest = i;
    centers.push([...data[farthest]]);
    for (let i = 0; i < data.length; i++) closest[i] = Math.min(closest[i], squaredEuclidean(data[i], centers[centers.length - 1]));
  }
  return centers;
}
function recomputeCenters(data, labels, k, oldCenters, sampleWeight = null) {
  const dimension = data[0].length;
  const sums = Array.from({ length: k }, () => new Array(dimension).fill(0));
  const weights = new Array(k).fill(0);
  data.forEach((row, index) => {
    const weight = sampleWeight ? sampleWeight[index] : 1;
    weights[labels[index]] += weight;
    for (let j = 0; j < dimension; j++) sums[labels[index]][j] += row[j] * weight;
  });
  const centers = sums.map((sum, index) => {
    if (weights[index] === 0) return [...oldCenters[index]];
    return sum.map((value) => value / weights[index]);
  });
  return { centers, weights };
}
function rescueEmptyClusters(data, labels, centers, distances) {
  const counts = new Array(centers.length).fill(0);
  labels.forEach((label) => counts[label]++);
  const rescued = centers.map((row) => [...row]);
  const order = data.map((_, index) => index).sort((a, b) => distances[b] - distances[a]);
  let cursor = 0;
  for (let cluster = 0; cluster < centers.length; cluster++) {
    if (counts[cluster] > 0) continue;
    while (cursor < order.length && counts[labels[order[cursor]]] <= 1) cursor++;
    if (cursor >= order.length) break;
    const point = order[cursor++];
    counts[labels[point]]--;
    labels[point] = cluster;
    counts[cluster]++;
    rescued[cluster] = [...data[point]];
  }
  return rescued;
}
export class KMeans {
  constructor(options = {}) {
    this.k = options.k ?? options.nClusters ?? 3;
    this.maxIter = options.maxIter ?? 300;
    this.tol = options.tol ?? 1e-6;
    this.init = options.init ?? "k-means++";
    this.nInit = options.nInit ?? 4;
    this.seed = options.seed ?? 42;
    this.metric = options.metric ?? "euclidean";
    this.algorithm = options.algorithm ?? "lloyd";
  }
  fit(data, sampleWeight = null) {
    validateDataset(data);
    assertK(this.k, data.length);
    const rng = createRNG(this.seed);
    let best = null;
    const runs = Array.isArray(this.init) ? 1 : this.nInit;
    for (let run = 0; run < runs; run++) {
      const runRng = rng.fork(`run-${run}`);
      const initial = Array.isArray(this.init)
        ? this.init.map((row) => [...row])
        : this.init === "random"
          ? randomInit(data, this.k, runRng)
          : this.init === "farthest"
            ? farthestPointInit(data, this.k, runRng)
            : kmeansPlusPlusInit(data, this.k, runRng);
      const result = this.runLloyd(data, initial, sampleWeight);
      if (!best || result.inertia < best.inertia) best = result;
    }
    this.clusterCenters_ = best.centers;
    this.labels_ = best.labels;
    this.inertia_ = best.inertia;
    this.nIter_ = best.iterations;
    this.history_ = best.history;
    this.clusterSizes_ = best.sizes;
    return this;
  }
  runLloyd(data, initialCenters, sampleWeight = null) {
    let centers = initialCenters.map((row) => [...row]);
    let labels = new Array(data.length).fill(0);
    const history = [];
    let iterations = 0;
    for (let iteration = 0; iteration < this.maxIter; iteration++) {
      iterations++;
      const assignment = assignToCenters(data, centers, this.metric);
      labels = assignment.labels;
      centers = rescueEmptyClusters(data, labels, centers, assignment.distances);
      const recomputed = recomputeCenters(data, labels, this.k, centers, sampleWeight);
      const shift = Math.max(...recomputed.centers.map((center, index) => euclidean(center, centers[index])));
      centers = recomputed.centers;
      const currentInertia = weightedInertia(data, labels, centers, sampleWeight);
      history.push({ iteration, inertia: currentInertia, shift });
      if (shift <= this.tol) break;
    }
    const finalAssignment = assignToCenters(data, centers, this.metric);
    labels = finalAssignment.labels;
    centers = rescueEmptyClusters(data, labels, centers, finalAssignment.distances);
    const final = recomputeCenters(data, labels, this.k, centers, sampleWeight);
    centers = final.centers;
    const finalAssignment2 = assignToCenters(data, centers, this.metric);
    labels = finalAssignment2.labels;
    const sizes = new Array(this.k).fill(0);
    labels.forEach((label) => sizes[label]++);
    return { centers, labels, inertia: weightedInertia(data, labels, centers, sampleWeight), iterations, history, sizes };
  }
  predict(data) {
    this.assertFitted();
    return assignToCenters(data, this.clusterCenters_, this.metric).labels;
  }
  fitPredict(data, sampleWeight = null) {
    return this.fit(data, sampleWeight).labels_;
  }
  transform(data) {
    this.assertFitted();
    const distance = distanceFunction(this.metric);
    return data.map((row) => this.clusterCenters_.map((center) => distance(row, center)));
  }
  score(data) {
    return -inertia(data, this.predict(data), this.clusterCenters_);
  }
  assertFitted() {
    if (!this.clusterCenters_) throw new Error("KMeans is not fitted");
  }
  checkpoint() {
    return {
      type: "KMeans",
      version: 1,
      params: { k: this.k, maxIter: this.maxIter, tol: this.tol, seed: this.seed, metric: typeof this.metric === "string" ? this.metric : "euclidean" },
      clusterCenters: this.clusterCenters_,
      labels: this.labels_,
      inertia: this.inertia_,
      nIter: this.nIter_,
      history: this.history_,
    };
  }
  toJSON() {
    return this.checkpoint();
  }
  static fromCheckpoint(checkpoint) {
    const model = new KMeans(checkpoint.params);
    model.clusterCenters_ = checkpoint.clusterCenters.map((row) => [...row]);
    model.labels_ = checkpoint.labels ? [...checkpoint.labels] : null;
    model.inertia_ = checkpoint.inertia;
    model.nIter_ = checkpoint.nIter;
    model.history_ = checkpoint.history ?? [];
    return model;
  }
}
export function weightedInertia(data, labels, centers, sampleWeight = null) {
  let total = 0;
  data.forEach((row, index) => {
    total += (sampleWeight ? sampleWeight[index] : 1) * squaredEuclidean(row, centers[labels[index]]);
  });
  return total;
}
export class MiniBatchKMeans {
  constructor(options = {}) {
    this.k = options.k ?? options.nClusters ?? 3;
    this.batchSize = options.batchSize ?? 64;
    this.maxIter = options.maxIter ?? 200;
    this.seed = options.seed ?? 42;
    this.initSize = options.initSize ?? null;
    this.reassignmentRatio = options.reassignmentRatio ?? 0.01;
    this.tol = options.tol ?? 1e-6;
  }
  fit(data) {
    validateDataset(data);
    assertK(this.k, data.length);
    const rng = createRNG(this.seed);
    const initSize = Math.min(data.length, this.initSize ?? Math.max(this.batchSize * 3, this.k * 10));
    const initIndices = rng.sample(data.map((_, index) => index), initSize);
    const initData = initIndices.map((index) => data[index]);
    this.clusterCenters_ = kmeansPlusPlusInit(initData, this.k, rng);
    this.counts_ = new Array(this.k).fill(0);
    this.history_ = [];
    let previousInertia = Infinity;
    for (let iteration = 0; iteration < this.maxIter; iteration++) {
      const batchIndices = Array.from({ length: Math.min(this.batchSize, data.length) }, () => rng.randint(0, data.length));
      const batch = batchIndices.map((index) => data[index]);
      const { labels } = assignToCenters(batch, this.clusterCenters_);
      const batchCounts = new Array(this.k).fill(0);
      labels.forEach((label) => {
        this.counts_[label]++;
        batchCounts[label]++;
      });
      for (let cluster = 0; cluster < this.k; cluster++) {
        if (batchCounts[cluster] === 0) continue;
        const learningRate = batchCounts[cluster] / Math.max(1, this.counts_[cluster]);
        const members = batch.filter((_, index) => labels[index] === cluster);
        const dimension = data[0].length;
        for (let j = 0; j < dimension; j++) {
          const batchMean = members.reduce((sum, row) => sum + row[j], 0) / members.length;
          this.clusterCenters_[cluster][j] = (1 - learningRate) * this.clusterCenters_[cluster][j] + learningRate * batchMean;
        }
      }
      if (this.reassignmentRatio > 0 && iteration > 0 && iteration % 20 === 0) this.reassignWeakCenters(data, rng);
      if (iteration % 10 === 0 || iteration === this.maxIter - 1) {
        const assignment = assignToCenters(data, this.clusterCenters_);
        const current = inertia(data, assignment.labels, this.clusterCenters_);
        this.history_.push({ iteration, inertia: current, counts: [...this.counts_] });
        if (Math.abs(previousInertia - current) <= this.tol * Math.max(1, previousInertia) && iteration > 20) break;
        previousInertia = current;
      }
    }
    const assignment = assignToCenters(data, this.clusterCenters_);
    this.labels_ = assignment.labels;
    this.inertia_ = inertia(data, this.labels_, this.clusterCenters_);
    this.nIter_ = this.history_.length;
    return this;
  }
  reassignWeakCenters(data, rng) {
    const total = this.counts_.reduce((a, b) => a + b, 0);
    const threshold = (total / this.k) * this.reassignmentRatio;
    const assignment = assignToCenters(data, this.clusterCenters_);
    const farthest = data.map((_, index) => index).sort((a, b) => assignment.distances[b] - assignment.distances[a]);
    let cursor = 0;
    for (let cluster = 0; cluster < this.k; cluster++) {
      if (this.counts_[cluster] >= threshold) continue;
      const point = farthest[cursor++] ?? rng.randint(0, data.length);
      this.clusterCenters_[cluster] = [...data[point]];
      this.counts_[cluster] = Math.round(total / this.k);
    }
  }
  partialFit(batch) {
    validateDataset(batch);
    if (!this.clusterCenters_) {
      const rng = createRNG(this.seed);
      this.clusterCenters_ = kmeansPlusPlusInit(batch, Math.min(this.k, batch.length), rng);
      this.counts_ = new Array(this.k).fill(0);
      this.history_ = [];
    }
    const { labels } = assignToCenters(batch, this.clusterCenters_);
    batch.forEach((row, index) => {
      const cluster = labels[index];
      this.counts_[cluster]++;
      const rate = 1 / this.counts_[cluster];
      for (let j = 0; j < row.length; j++) {
        this.clusterCenters_[cluster][j] = (1 - rate) * this.clusterCenters_[cluster][j] + rate * row[j];
      }
    });
    return this;
  }
  predict(data) {
    if (!this.clusterCenters_) throw new Error("MiniBatchKMeans is not fitted");
    return assignToCenters(data, this.clusterCenters_).labels;
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
  checkpoint() {
    return { type: "MiniBatchKMeans", version: 1, params: { k: this.k, batchSize: this.batchSize, seed: this.seed }, clusterCenters: this.clusterCenters_, counts: this.counts_, labels: this.labels_, inertia: this.inertia_, history: this.history_ };
  }
  toJSON() {
    return this.checkpoint();
  }
  static fromCheckpoint(checkpoint) {
    const model = new MiniBatchKMeans(checkpoint.params);
    model.clusterCenters_ = checkpoint.clusterCenters.map((row) => [...row]);
    model.counts_ = [...checkpoint.counts];
    model.labels_ = checkpoint.labels;
    model.inertia_ = checkpoint.inertia;
    model.history_ = checkpoint.history ?? [];
    return model;
  }
}
export class BisectingKMeans {
  constructor(options = {}) {
    this.k = options.k ?? options.nClusters ?? 3;
    this.seed = options.seed ?? 42;
    this.nInit = options.nInit ?? 3;
    this.bisectingStrategy = options.bisectingStrategy ?? "largest-inertia";
  }
  fit(data) {
    validateDataset(data);
    assertK(this.k, data.length);
    let clusters = [data.map((_, index) => index)];
    this.splits_ = [];
    const rng = createRNG(this.seed);
    while (clusters.length < this.k) {
      let splitIndex = 0;
      let bestScore = -Infinity;
      clusters.forEach((indices, index) => {
        if (indices.length < 2) return;
        const subset = indices.map((point) => data[point]);
        const center = subset[0].map((_, j) => subset.reduce((sum, row) => sum + row[j], 0) / subset.length);
        const clusterInertia = subset.reduce((sum, row) => sum + squaredEuclidean(row, center), 0);
        const score = this.bisectingStrategy === "largest-cluster" ? indices.length : clusterInertia;
        if (score > bestScore) {
          bestScore = score;
          splitIndex = index;
        }
      });
      const target = clusters[splitIndex];
      if (target.length < 2) break;
      const subset = target.map((index) => data[index]);
      const model = new KMeans({ k: 2, seed: rng.fork(`split-${clusters.length}`).seed, nInit: this.nInit }).fit(subset);
      const left = target.filter((_, index) => model.labels_[index] === 0);
      const right = target.filter((_, index) => model.labels_[index] === 1);
      if (left.length === 0 || right.length === 0) break;
      this.splits_.push({ parentSize: target.length, leftSize: left.length, rightSize: right.length, inertia: model.inertia_ });
      clusters.splice(splitIndex, 1, left, right);
    }
    this.labels_ = new Array(data.length);
    clusters.forEach((indices, label) => indices.forEach((index) => {
      this.labels_[index] = label;
    }));
    this.clusterCenters_ = clusters.map((indices) => data[0].map((_, j) => indices.reduce((sum, index) => sum + data[index][j], 0) / indices.length));
    this.inertia_ = inertia(data, this.labels_, this.clusterCenters_);
    return this;
  }
  predict(data) {
    return assignToCenters(data, this.clusterCenters_).labels;
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
}
export class KMedoids {
  constructor(options = {}) {
    this.k = options.k ?? options.nClusters ?? 3;
    this.seed = options.seed ?? 42;
    this.maxIter = options.maxIter ?? 100;
    this.metric = options.metric ?? "euclidean";
    this.method = options.method ?? "pam";
  }
  fit(data) {
    validateDataset(data);
    assertK(this.k, data.length);
    const rng = createRNG(this.seed);
    const distance = distanceFunction(this.metric);
    const distances = data.map((row) => data.map((other) => distance(row, other)));
    let medoids = this.buildPhase(distances);
    let assignment = this.assign(distances, medoids);
    let cost = assignment.cost;
    this.history_ = [{ iteration: 0, cost, medoids: [...medoids] }];
    if (this.method === "pam") {
      for (let iteration = 0; iteration < this.maxIter; iteration++) {
        let bestSwap = null;
        let bestCost = cost;
        for (let m = 0; m < medoids.length; m++) {
          for (let candidate = 0; candidate < data.length; candidate++) {
            if (medoids.includes(candidate)) continue;
            const trial = [...medoids];
            trial[m] = candidate;
            const trialCost = this.assign(distances, trial).cost;
            if (trialCost < bestCost - 1e-12) {
              bestCost = trialCost;
              bestSwap = trial;
            }
          }
        }
        if (!bestSwap) break;
        medoids = bestSwap;
        cost = bestCost;
        assignment = this.assign(distances, medoids);
        this.history_.push({ iteration: iteration + 1, cost, medoids: [...medoids] });
      }
    } else {
      for (let iteration = 0; iteration < this.maxIter; iteration++) {
        const next = medoids.map((_, cluster) => {
          const members = data.map((_, index) => index).filter((index) => assignment.labels[index] === cluster);
          let best = medoids[cluster];
          let bestCost = Infinity;
          for (const candidate of members) {
            const memberCost = members.reduce((sum, index) => sum + distances[index][candidate], 0);
            if (memberCost < bestCost) {
              bestCost = memberCost;
              best = candidate;
            }
          }
          return best;
        });
        const nextAssignment = this.assign(distances, next);
        if (next.every((value, index) => value === medoids[index])) break;
        medoids = next;
        assignment = nextAssignment;
        cost = assignment.cost;
        this.history_.push({ iteration: iteration + 1, cost, medoids: [...medoids] });
      }
    }
    this.medoidIndices_ = medoids;
    this.clusterCenters_ = medoids.map((index) => [...data[index]]);
    this.labels_ = assignment.labels;
    this.cost_ = cost;
    this.inertia_ = inertia(data, this.labels_, this.clusterCenters_);
    return this;
  }
  buildPhase(distances) {
    const n = distances.length;
    const totals = distances.map((row) => row.reduce((a, b) => a + b, 0));
    const medoids = [totals.indexOf(Math.min(...totals))];
    while (medoids.length < this.k) {
      let bestCandidate = -1;
      let bestGain = -Infinity;
      for (let candidate = 0; candidate < n; candidate++) {
        if (medoids.includes(candidate)) continue;
        let gain = 0;
        for (let i = 0; i < n; i++) {
          const current = Math.min(...medoids.map((medoid) => distances[i][medoid]));
          gain += Math.max(0, current - distances[i][candidate]);
        }
        if (gain > bestGain) {
          bestGain = gain;
          bestCandidate = candidate;
        }
      }
      medoids.push(bestCandidate);
    }
    return medoids;
  }
  assign(distances, medoids) {
    const labels = new Array(distances.length);
    let cost = 0;
    distances.forEach((row, index) => {
      let best = 0;
      let bestDistance = Infinity;
      medoids.forEach((medoid, cluster) => {
        if (row[medoid] < bestDistance) {
          bestDistance = row[medoid];
          best = cluster;
        }
      });
      labels[index] = best;
      cost += bestDistance;
    });
    return { labels, cost };
  }
  predict(data) {
    return assignToCenters(data, this.clusterCenters_, this.metric).labels;
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
}
export function geometricMedian(points, iterations = 100, tolerance = 1e-9) {
  validateDataset(points);
  let estimate = points[0].map((_, j) => points.reduce((sum, row) => sum + row[j], 0) / points.length);
  for (let iteration = 0; iteration < iterations; iteration++) {
    const numerator = new Array(points[0].length).fill(0);
    let denominator = 0;
    for (const point of points) {
      const distance = Math.max(euclidean(point, estimate), 1e-12);
      const weight = 1 / distance;
      denominator += weight;
      point.forEach((value, j) => {
        numerator[j] += value * weight;
      });
    }
    const next = numerator.map((value) => value / denominator);
    if (euclidean(next, estimate) < tolerance) return next;
    estimate = next;
  }
  return estimate;
}
export class KMedians {
  constructor(options = {}) {
    this.k = options.k ?? 3;
    this.seed = options.seed ?? 42;
    this.maxIter = options.maxIter ?? 100;
  }
  fit(data) {
    validateDataset(data);
    const rng = createRNG(this.seed);
    let centers = kmeansPlusPlusInit(data, this.k, rng);
    let labels = [];
    this.history_ = [];
    for (let iteration = 0; iteration < this.maxIter; iteration++) {
      const assignment = assignToCenters(data, centers, "manhattan");
      labels = assignment.labels;
      const next = centers.map((center, cluster) => {
        const members = data.filter((_, index) => labels[index] === cluster);
        if (members.length === 0) return center;
        return center.map((_, j) => {
          const sorted = members.map((row) => row[j]).sort((a, b) => a - b);
          const middle = Math.floor(sorted.length / 2);
          return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
        });
      });
      const shift = Math.max(...next.map((center, index) => euclidean(center, centers[index])));
      centers = next;
      this.history_.push({ iteration, cost: assignment.distances.reduce((a, b) => a + b, 0), shift });
      if (shift < 1e-9) break;
    }
    this.clusterCenters_ = centers;
    this.labels_ = assignToCenters(data, centers, "manhattan").labels;
    this.cost_ = data.reduce((sum, row, index) => sum + Math.abs(row.reduce((s, v, j) => s + Math.abs(v - centers[this.labels_[index]][j]), 0)), 0);
    return this;
  }
  predict(data) {
    return assignToCenters(data, this.clusterCenters_, "manhattan").labels;
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
}
export class FuzzyCMeans {
  constructor(options = {}) {
    this.k = options.k ?? 3;
    this.m = options.m ?? 2;
    this.maxIter = options.maxIter ?? 200;
    this.tol = options.tol ?? 1e-6;
    this.seed = options.seed ?? 42;
  }
  fit(data) {
    validateDataset(data);
    if (this.m <= 1) throw new RangeError("fuzzifier m must be > 1");
    const rng = createRNG(this.seed);
    let centers = kmeansPlusPlusInit(data, this.k, rng);
    this.history_ = [];
    let memberships = null;
    for (let iteration = 0; iteration < this.maxIter; iteration++) {
      memberships = this.computeMemberships(data, centers);
      const next = centers.map((_, cluster) => {
        const weights = memberships.map((row) => Math.pow(row[cluster], this.m));
        const total = weights.reduce((a, b) => a + b, 0);
        return data[0].map((_, j) => data.reduce((sum, row, index) => sum + weights[index] * row[j], 0) / total);
      });
      const shift = Math.max(...next.map((center, index) => euclidean(center, centers[index])));
      centers = next;
      const objective = data.reduce((sum, row, index) => sum + memberships[index].reduce((inner, u, cluster) => inner + Math.pow(u, this.m) * squaredEuclidean(row, centers[cluster]), 0), 0);
      this.history_.push({ iteration, objective, shift });
      if (shift < this.tol) break;
    }
    this.clusterCenters_ = centers;
    this.memberships_ = this.computeMemberships(data, centers);
    this.labels_ = this.memberships_.map((row) => row.indexOf(Math.max(...row)));
    this.partitionCoefficient_ = this.memberships_.reduce((sum, row) => sum + row.reduce((inner, u) => inner + u * u, 0), 0) / data.length;
    this.partitionEntropy_ = -this.memberships_.reduce((sum, row) => sum + row.reduce((inner, u) => inner + (u > 0 ? u * Math.log(u) : 0), 0), 0) / data.length;
    return this;
  }
  computeMemberships(data, centers) {
    const exponent = 2 / (this.m - 1);
    return data.map((row) => {
      const distances = centers.map((center) => euclidean(row, center));
      const zeroIndex = distances.indexOf(0);
      if (zeroIndex >= 0) return centers.map((_, index) => (index === zeroIndex ? 1 : 0));
      const raw = distances.map((distance) => Math.pow(1 / distance, exponent));
      const total = raw.reduce((a, b) => a + b, 0);
      return raw.map((value) => value / total);
    });
  }
  predict(data) {
    return this.computeMemberships(data, this.clusterCenters_).map((row) => row.indexOf(Math.max(...row)));
  }
  predictMemberships(data) {
    return this.computeMemberships(data, this.clusterCenters_);
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
}
export class SphericalKMeans {
  constructor(options = {}) {
    this.k = options.k ?? 3;
    this.seed = options.seed ?? 42;
    this.maxIter = options.maxIter ?? 100;
  }
  fit(data) {
    validateDataset(data);
    const normalized = normalizeRows(data);
    const rng = createRNG(this.seed);
    let centers = kmeansPlusPlusInit(normalized, this.k, rng).map(normalizeVector);
    let labels = [];
    this.history_ = [];
    for (let iteration = 0; iteration < this.maxIter; iteration++) {
      labels = normalized.map((row) => {
        let best = 0;
        let bestSimilarity = -Infinity;
        centers.forEach((center, index) => {
          const similarity = row.reduce((sum, value, j) => sum + value * center[j], 0);
          if (similarity > bestSimilarity) {
            bestSimilarity = similarity;
            best = index;
          }
        });
        return best;
      });
      const next = centers.map((center, cluster) => {
        const members = normalized.filter((_, index) => labels[index] === cluster);
        if (members.length === 0) return center;
        return normalizeVector(center.map((_, j) => members.reduce((sum, row) => sum + row[j], 0)));
      });
      const shift = Math.max(...next.map((center, index) => euclidean(center, centers[index])));
      centers = next;
      this.history_.push({ iteration, shift });
      if (shift < 1e-9) break;
    }
    this.clusterCenters_ = centers;
    this.labels_ = labels;
    return this;
  }
  predict(data) {
    return assignToCenters(normalizeRows(data), this.clusterCenters_, "cosine").labels;
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
}
export function assertK(k, n) {
  if (!Number.isInteger(k) || k < 1 || k > n) throw new RangeError(`k must be an integer in [1, ${n}]`);
}
