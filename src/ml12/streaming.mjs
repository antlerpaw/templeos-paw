// Streaming / online anomaly detectors: Welford moments, EWMA, CUSUM,
// Page-Hinkley, ADWIN-style windows, P2 quantile, reservoir, half-space
// trees and a sliding-window z-score detector.
import { assertVector, distance } from "./linalg.mjs";
import { makeRng } from "./rng.mjs";

export class OnlineMoments {
  constructor(dim) {
    this.dim = dim;
    this.count = 0;
    this.mean = new Array(dim).fill(0);
    this.m2 = new Array(dim).fill(0);
    this.min = new Array(dim).fill(Infinity);
    this.max = new Array(dim).fill(-Infinity);
  }

  update(x) {
    assertVector(x, this.dim);
    this.count += 1;
    for (let j = 0; j < this.dim; j++) {
      const delta = x[j] - this.mean[j];
      this.mean[j] += delta / this.count;
      const delta2 = x[j] - this.mean[j];
      this.m2[j] += delta * delta2;
      if (x[j] < this.min[j]) this.min[j] = x[j];
      if (x[j] > this.max[j]) this.max[j] = x[j];
    }
    return this;
  }

  variance(sample = true) {
    const denom = sample ? Math.max(1, this.count - 1) : Math.max(1, this.count);
    return this.m2.map((v) => v / denom);
  }

  sd() {
    return this.variance().map((v) => Math.sqrt(v));
  }

  zScores(x) {
    const sds = this.sd();
    return x.map((v, j) => (v - this.mean[j]) / (sds[j] || 1));
  }

  score(x) {
    const zs = this.zScores(x);
    return Math.sqrt(zs.reduce((acc, z) => acc + z * z, 0) / zs.length);
  }

  merge(other) {
    if (other.dim !== this.dim) throw new RangeError("dimension mismatch");
    const total = this.count + other.count;
    if (total === 0) return this;
    for (let j = 0; j < this.dim; j++) {
      const delta = other.mean[j] - this.mean[j];
      this.mean[j] += (delta * other.count) / total;
      this.m2[j] +=
        other.m2[j] + (delta * delta * this.count * other.count) / total;
      this.min[j] = Math.min(this.min[j], other.min[j]);
      this.max[j] = Math.max(this.max[j], other.max[j]);
    }
    this.count = total;
    return this;
  }

  snapshot() {
    return {
      dim: this.dim,
      count: this.count,
      mean: this.mean.slice(),
      m2: this.m2.slice(),
      min: this.min.slice(),
      max: this.max.slice(),
    };
  }

  static restore(snapshot) {
    const moments = new OnlineMoments(snapshot.dim);
    moments.count = snapshot.count;
    moments.mean = snapshot.mean.slice();
    moments.m2 = snapshot.m2.slice();
    moments.min = snapshot.min.slice();
    moments.max = snapshot.max.slice();
    return moments;
  }
}

export class OnlineCovariance {
  constructor(dim, forgetting = 1) {
    this.dim = dim;
    this.forgetting = forgetting;
    this.count = 0;
    this.weight = 0;
    this.mean = new Array(dim).fill(0);
    this.scatter = Array.from({ length: dim }, () => new Array(dim).fill(0));
  }

  update(x) {
    assertVector(x, this.dim);
    this.count += 1;
    const decay = this.forgetting;
    const newWeight = this.weight * decay + 1;
    const delta = x.map((v, j) => v - this.mean[j]);
    for (let j = 0; j < this.dim; j++) {
      this.mean[j] += delta[j] / newWeight;
    }
    const deltaAfter = x.map((v, j) => v - this.mean[j]);
    for (let i = 0; i < this.dim; i++) {
      for (let j = 0; j < this.dim; j++) {
        this.scatter[i][j] =
          this.scatter[i][j] * decay + delta[i] * deltaAfter[j];
      }
    }
    this.weight = newWeight;
    return this;
  }

  covariance() {
    const denom = Math.max(1, this.weight - 1);
    return this.scatter.map((row) => row.map((v) => v / denom));
  }
}

export class EwmaDetector {
  constructor(options = {}) {
    this.alpha = options.alpha ?? 0.05;
    this.warmup = options.warmup ?? 20;
    this.dim = null;
    this.mean = null;
    this.variance = null;
    this.count = 0;
  }

  update(x) {
    if (this.dim === null) {
      this.dim = x.length;
      this.mean = x.slice();
      this.variance = new Array(this.dim).fill(1);
      this.count = 1;
      return { score: 0, warmup: true };
    }
    assertVector(x, this.dim);
    const score = this.score(x);
    for (let j = 0; j < this.dim; j++) {
      const delta = x[j] - this.mean[j];
      this.mean[j] += this.alpha * delta;
      this.variance[j] =
        (1 - this.alpha) * (this.variance[j] + this.alpha * delta * delta);
    }
    this.count += 1;
    return { score, warmup: this.count <= this.warmup };
  }

  score(x) {
    if (this.mean === null) return 0;
    let total = 0;
    for (let j = 0; j < this.dim; j++) {
      const z = (x[j] - this.mean[j]) / Math.sqrt(this.variance[j] || 1);
      total += z * z;
    }
    return Math.sqrt(total / this.dim);
  }

  snapshot() {
    return {
      type: "EwmaDetector",
      alpha: this.alpha,
      warmup: this.warmup,
      dim: this.dim,
      mean: this.mean,
      variance: this.variance,
      count: this.count,
    };
  }

  static restore(snapshot) {
    const detector = new EwmaDetector(snapshot);
    detector.dim = snapshot.dim;
    detector.mean = snapshot.mean;
    detector.variance = snapshot.variance;
    detector.count = snapshot.count;
    return detector;
  }
}

export class CusumDetector {
  // Two-sided CUSUM on a univariate stream (or the norm of a vector).
  constructor(options = {}) {
    this.drift = options.drift ?? 0.5;
    this.threshold = options.threshold ?? 5;
    this.targetMean = options.targetMean ?? null;
    this.targetSd = options.targetSd ?? null;
    this.warmup = options.warmup ?? 30;
    this.buffer = [];
    this.sumHigh = 0;
    this.sumLow = 0;
    this.count = 0;
    this.alarms = 0;
  }

  update(value) {
    const scalar = Array.isArray(value)
      ? Math.sqrt(value.reduce((acc, v) => acc + v * v, 0))
      : value;
    this.count += 1;
    if (this.targetMean === null) {
      this.buffer.push(scalar);
      if (this.buffer.length >= this.warmup) {
        const mean = this.buffer.reduce((a, b) => a + b, 0) / this.buffer.length;
        const variance =
          this.buffer.reduce((acc, v) => acc + (v - mean) ** 2, 0) /
          Math.max(1, this.buffer.length - 1);
        this.targetMean = mean;
        this.targetSd = Math.sqrt(variance) || 1;
        this.buffer = [];
      }
      return { score: 0, alarm: false, warmup: true };
    }
    const z = (scalar - this.targetMean) / (this.targetSd || 1);
    this.sumHigh = Math.max(0, this.sumHigh + z - this.drift);
    this.sumLow = Math.max(0, this.sumLow - z - this.drift);
    const score = Math.max(this.sumHigh, this.sumLow);
    const alarm = score >= this.threshold;
    if (alarm) {
      this.alarms += 1;
      this.sumHigh = 0;
      this.sumLow = 0;
    }
    return { score, alarm, warmup: false, z };
  }

  snapshot() {
    return {
      type: "CusumDetector",
      drift: this.drift,
      threshold: this.threshold,
      targetMean: this.targetMean,
      targetSd: this.targetSd,
      warmup: this.warmup,
      sumHigh: this.sumHigh,
      sumLow: this.sumLow,
      count: this.count,
      alarms: this.alarms,
    };
  }

  static restore(snapshot) {
    const detector = new CusumDetector(snapshot);
    detector.sumHigh = snapshot.sumHigh;
    detector.sumLow = snapshot.sumLow;
    detector.count = snapshot.count;
    detector.alarms = snapshot.alarms;
    return detector;
  }
}

export class PageHinkleyDetector {
  constructor(options = {}) {
    this.delta = options.delta ?? 0.005;
    this.threshold = options.threshold ?? 50;
    this.alpha = options.alpha ?? 1 - 0.0001;
    this.mean = 0;
    this.sum = 0;
    this.minSum = 0;
    this.count = 0;
    this.alarms = 0;
  }

  update(value) {
    const scalar = Array.isArray(value)
      ? Math.sqrt(value.reduce((acc, v) => acc + v * v, 0))
      : value;
    this.count += 1;
    this.mean += (scalar - this.mean) / this.count;
    this.sum = this.alpha * this.sum + (scalar - this.mean - this.delta);
    if (this.sum < this.minSum) this.minSum = this.sum;
    const score = this.sum - this.minSum;
    const alarm = score > this.threshold;
    if (alarm) {
      this.alarms += 1;
      this.sum = 0;
      this.minSum = 0;
      this.mean = scalar;
      this.count = 1;
    }
    return { score, alarm };
  }
}

export class AdwinLite {
  // ADWIN-style adaptive window: alarm when two sub-window means differ
  // by more than a Hoeffding-style bound.
  constructor(options = {}) {
    this.delta = options.delta ?? 0.002;
    this.maxWindow = options.maxWindow ?? 1000;
    this.window = [];
    this.alarms = 0;
  }

  update(value) {
    const scalar = Array.isArray(value)
      ? Math.sqrt(value.reduce((acc, v) => acc + v * v, 0))
      : value;
    this.window.push(scalar);
    if (this.window.length > this.maxWindow) this.window.shift();
    const n = this.window.length;
    if (n < 20) return { score: 0, alarm: false, windowSize: n };
    let bestScore = 0;
    let bestCut = -1;
    const prefix = [0];
    for (const v of this.window) prefix.push(prefix[prefix.length - 1] + v);
    for (let cut = 10; cut <= n - 10; cut += 5) {
      const meanLeft = prefix[cut] / cut;
      const meanRight = (prefix[n] - prefix[cut]) / (n - cut);
      const harmonic = 1 / (1 / cut + 1 / (n - cut));
      const epsilon = Math.sqrt(
        (1 / (2 * harmonic)) * Math.log(4 * n / this.delta),
      );
      const diff = Math.abs(meanLeft - meanRight);
      const score = diff / Math.max(epsilon, 1e-12);
      if (score > bestScore) {
        bestScore = score;
        bestCut = cut;
      }
    }
    const alarm = bestScore > 1;
    if (alarm) {
      this.alarms += 1;
      this.window = this.window.slice(bestCut);
    }
    return { score: bestScore, alarm, windowSize: this.window.length };
  }
}

export class P2Quantile {
  // Jain-Chlamtac P2 algorithm for a single streaming quantile.
  constructor(probability = 0.5) {
    this.p = probability;
    this.buffer = [];
    this.heights = null;
    this.positions = null;
    this.desired = null;
    this.count = 0;
  }

  update(value) {
    this.count += 1;
    if (this.heights === null) {
      this.buffer.push(value);
      if (this.buffer.length === 5) {
        this.heights = this.buffer.slice().sort((a, b) => a - b);
        this.positions = [1, 2, 3, 4, 5];
        const p = this.p;
        this.desired = [1, 1 + 2 * p, 1 + 4 * p, 3 + 2 * p, 5];
        this.increments = [0, p / 2, p, (1 + p) / 2, 1];
        this.buffer = [];
      }
      return this.estimate();
    }
    let cell;
    if (value < this.heights[0]) {
      this.heights[0] = value;
      cell = 0;
    } else if (value >= this.heights[4]) {
      this.heights[4] = value;
      cell = 3;
    } else {
      cell = 0;
      while (value >= this.heights[cell + 1]) cell += 1;
    }
    for (let i = cell + 1; i < 5; i++) this.positions[i] += 1;
    for (let i = 0; i < 5; i++) this.desired[i] += this.increments[i];
    for (let i = 1; i < 4; i++) {
      const diff = this.desired[i] - this.positions[i];
      const canMoveUp = diff >= 1 && this.positions[i + 1] - this.positions[i] > 1;
      const canMoveDown = diff <= -1 && this.positions[i - 1] - this.positions[i] < -1;
      if (!canMoveUp && !canMoveDown) continue;
      const sign = diff > 0 ? 1 : -1;
      const parabolic = this.parabolic(i, sign);
      if (parabolic > this.heights[i - 1] && parabolic < this.heights[i + 1]) {
        this.heights[i] = parabolic;
      } else {
        this.heights[i] = this.linear(i, sign);
      }
      this.positions[i] += sign;
    }
    return this.estimate();
  }

  parabolic(i, sign) {
    const q = this.heights;
    const n = this.positions;
    return (
      q[i] +
      (sign / (n[i + 1] - n[i - 1])) *
        (((n[i] - n[i - 1] + sign) * (q[i + 1] - q[i])) / (n[i + 1] - n[i]) +
          ((n[i + 1] - n[i] - sign) * (q[i] - q[i - 1])) / (n[i] - n[i - 1]))
    );
  }

  linear(i, sign) {
    const q = this.heights;
    const n = this.positions;
    return q[i] + (sign * (q[i + sign] - q[i])) / (n[i + sign] - n[i]);
  }

  estimate() {
    if (this.heights !== null) return this.heights[2];
    if (this.buffer.length === 0) return 0;
    const sorted = this.buffer.slice().sort((a, b) => a - b);
    return sorted[Math.floor(this.p * (sorted.length - 1))];
  }
}

export class ReservoirSampler {
  constructor(capacity, seed = 42) {
    this.capacity = capacity;
    this.rng = makeRng(seed);
    this.items = [];
    this.seen = 0;
  }

  update(item) {
    this.seen += 1;
    if (this.items.length < this.capacity) {
      this.items.push(item);
      return true;
    }
    const index = this.rng.int(0, this.seen);
    if (index < this.capacity) {
      this.items[index] = item;
      return true;
    }
    return false;
  }

  sample() {
    return this.items.slice();
  }
}

export class SlidingWindowDetector {
  constructor(options = {}) {
    this.windowSize = options.windowSize ?? 100;
    this.k = options.k ?? 5;
    this.window = [];
    this.count = 0;
  }

  update(x) {
    const score = this.score(x);
    this.window.push(x.slice());
    if (this.window.length > this.windowSize) this.window.shift();
    this.count += 1;
    return { score, warmup: this.window.length < this.k + 1 };
  }

  score(x) {
    if (this.window.length === 0) return 0;
    const distances = this.window
      .map((row) => distance(row, x))
      .sort((a, b) => a - b);
    const take = Math.min(this.k, distances.length);
    let total = 0;
    for (let i = 0; i < take; i++) total += distances[i];
    return total / take;
  }

  snapshot() {
    return {
      type: "SlidingWindowDetector",
      windowSize: this.windowSize,
      k: this.k,
      window: this.window,
      count: this.count,
    };
  }

  static restore(snapshot) {
    const detector = new SlidingWindowDetector(snapshot);
    detector.window = snapshot.window.map((row) => row.slice());
    detector.count = snapshot.count;
    return detector;
  }
}

class HalfSpaceNode {
  constructor(ranges, depth, maxDepth, rng) {
    this.mass = 0;
    this.latestMass = 0;
    this.leaf = depth >= maxDepth;
    if (this.leaf) return;
    this.feature = rng.int(0, ranges.length);
    const [low, high] = ranges[this.feature];
    this.split = (low + high) / 2;
    const leftRanges = ranges.map((range, j) =>
      j === this.feature ? [range[0], this.split] : range.slice(),
    );
    const rightRanges = ranges.map((range, j) =>
      j === this.feature ? [this.split, range[1]] : range.slice(),
    );
    this.left = new HalfSpaceNode(leftRanges, depth + 1, maxDepth, rng);
    this.right = new HalfSpaceNode(rightRanges, depth + 1, maxDepth, rng);
  }

  update(x, latest) {
    if (latest) this.latestMass += 1;
    else this.mass += 1;
    if (this.leaf) return;
    if (x[this.feature] < this.split) this.left.update(x, latest);
    else this.right.update(x, latest);
  }

  score(x, depth, referenceSize) {
    const mass = this.mass;
    if (this.leaf || mass <= 1) {
      return mass * Math.pow(2, depth);
    }
    const child = x[this.feature] < this.split ? this.left : this.right;
    return child.score(x, depth + 1, referenceSize);
  }

  rotate() {
    this.mass = this.latestMass;
    this.latestMass = 0;
    if (!this.leaf) {
      this.left.rotate();
      this.right.rotate();
    }
  }

  toJSON() {
    if (this.leaf) {
      return { leaf: true, mass: this.mass, latestMass: this.latestMass };
    }
    return {
      leaf: false,
      feature: this.feature,
      split: this.split,
      mass: this.mass,
      latestMass: this.latestMass,
      left: this.left.toJSON(),
      right: this.right.toJSON(),
    };
  }

  static fromJSON(data) {
    const node = Object.create(HalfSpaceNode.prototype);
    node.leaf = data.leaf;
    node.mass = data.mass;
    node.latestMass = data.latestMass;
    if (!data.leaf) {
      node.feature = data.feature;
      node.split = data.split;
      node.left = HalfSpaceNode.fromJSON(data.left);
      node.right = HalfSpaceNode.fromJSON(data.right);
    }
    return node;
  }
}

export class HalfSpaceTreesDetector {
  // Half-Space Trees (Tan et al. 2011) with reference/latest window masses.
  constructor(options = {}) {
    this.nTrees = options.nTrees ?? 25;
    this.maxDepth = options.maxDepth ?? 8;
    this.windowSize = options.windowSize ?? 250;
    this.seed = options.seed ?? 42;
    this.trees = [];
    this.ranges = null;
    this.countInWindow = 0;
    this.referenceReady = false;
  }

  initialize(ranges) {
    this.ranges = ranges;
    const rng = makeRng(this.seed);
    this.trees = Array.from(
      { length: this.nTrees },
      () => new HalfSpaceNode(ranges, 0, this.maxDepth, rng),
    );
    return this;
  }

  update(x) {
    if (this.trees.length === 0) {
      const ranges = x.map((v) => [v - 5, v + 5]);
      this.initialize(ranges);
    }
    let score = 0;
    if (this.referenceReady) {
      score = this.score(x);
    }
    for (const tree of this.trees) {
      tree.update(x, this.referenceReady);
    }
    this.countInWindow += 1;
    if (this.countInWindow >= this.windowSize) {
      for (const tree of this.trees) tree.rotate();
      this.countInWindow = 0;
      this.referenceReady = true;
    }
    return { score, warmup: !this.referenceReady };
  }

  score(x) {
    if (this.trees.length === 0) return 0;
    let total = 0;
    for (const tree of this.trees) {
      total += tree.score(x, 0, this.windowSize);
    }
    // Low mass in the landing leaf = anomalous, so invert.
    return -total / this.trees.length;
  }

  snapshot() {
    return {
      type: "HalfSpaceTreesDetector",
      nTrees: this.nTrees,
      maxDepth: this.maxDepth,
      windowSize: this.windowSize,
      seed: this.seed,
      ranges: this.ranges,
      trees: this.trees.map((tree) => tree.toJSON()),
      countInWindow: this.countInWindow,
      referenceReady: this.referenceReady,
    };
  }

  static restore(snapshot) {
    const detector = new HalfSpaceTreesDetector(snapshot);
    detector.ranges = snapshot.ranges;
    detector.trees = snapshot.trees.map((tree) => HalfSpaceNode.fromJSON(tree));
    detector.countInWindow = snapshot.countInWindow;
    detector.referenceReady = snapshot.referenceReady;
    return detector;
  }
}

export class StreamingEnsemble {
  // Runs several streaming detectors and averages their rank-free
  // z-normalised scores using running score moments.
  constructor(detectors) {
    this.detectors = detectors;
    this.scoreMoments = detectors.map(() => new OnlineMoments(1));
    this.count = 0;
  }

  update(x) {
    const raw = this.detectors.map((detector) => {
      const result = detector.update(x);
      return typeof result === "number" ? result : result.score;
    });
    const normalized = raw.map((score, i) => {
      const moments = this.scoreMoments[i];
      const sd = moments.sd()[0] || 1;
      const z = moments.count > 5 ? (score - moments.mean[0]) / sd : 0;
      moments.update([score]);
      return z;
    });
    this.count += 1;
    const score =
      normalized.reduce((acc, v) => acc + v, 0) / Math.max(1, normalized.length);
    return { score, raw, normalized };
  }
}

export function runStream(detector, X) {
  return X.map((x) => {
    const result = detector.update(x);
    return typeof result === "number" ? result : result.score;
  });
}
