// Isolation Forest and Extended Isolation Forest (Liu et al. 2008,
// Hariri et al. 2019). Anomalies isolate in fewer random splits.
import { BaseDetector, featureRanges } from "./base.mjs";
import { assertMatrix } from "./linalg.mjs";
import { makeRng } from "./rng.mjs";

const EULER_GAMMA = 0.5772156649015329;

export function harmonicNumber(n) {
  if (n <= 0) return 0;
  if (n < 50) {
    let total = 0;
    for (let i = 1; i <= n; i++) total += 1 / i;
    return total;
  }
  return Math.log(n) + EULER_GAMMA + 1 / (2 * n) - 1 / (12 * n * n);
}

export function averagePathLength(n) {
  // c(n): expected path length of an unsuccessful BST search.
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * harmonicNumber(n - 1) - (2 * (n - 1)) / n;
}

function buildTree(X, indices, depth, maxDepth, rng, dim) {
  if (indices.length <= 1 || depth >= maxDepth) {
    return { leaf: true, size: indices.length };
  }
  // Pick a feature that actually varies inside this node.
  const order = rng.shuffle(Array.from({ length: dim }, (_, j) => j));
  for (const feature of order) {
    let min = Infinity;
    let max = -Infinity;
    for (const i of indices) {
      const value = X[i][feature];
      if (value < min) min = value;
      if (value > max) max = value;
    }
    if (max <= min) continue;
    const split = rng.range(min, max);
    const left = [];
    const right = [];
    for (const i of indices) {
      if (X[i][feature] < split) left.push(i);
      else right.push(i);
    }
    if (left.length === 0 || right.length === 0) continue;
    return {
      leaf: false,
      feature,
      split,
      size: indices.length,
      left: buildTree(X, left, depth + 1, maxDepth, rng, dim),
      right: buildTree(X, right, depth + 1, maxDepth, rng, dim),
    };
  }
  return { leaf: true, size: indices.length };
}

function pathLength(node, x, depth = 0) {
  if (node.leaf) return depth + averagePathLength(node.size);
  if (x[node.feature] < node.split) {
    return pathLength(node.left, x, depth + 1);
  }
  return pathLength(node.right, x, depth + 1);
}

function countNodes(node) {
  if (node.leaf) return 1;
  return 1 + countNodes(node.left) + countNodes(node.right);
}

function treeDepth(node) {
  if (node.leaf) return 0;
  return 1 + Math.max(treeDepth(node.left), treeDepth(node.right));
}

export class IsolationForest extends BaseDetector {
  constructor(options = {}) {
    super(options);
    this.nTrees = options.nTrees ?? 100;
    this.subsample = options.subsample ?? 256;
    this.maxDepth = options.maxDepth ?? null;
    this.seed = options.seed ?? 42;
    this.trees = [];
    this.psi = 0;
  }

  fit(X) {
    const { n, dim } = assertMatrix(X);
    this.dim = dim;
    this.psi = Math.min(this.subsample, n);
    const depthLimit =
      this.maxDepth ?? Math.max(1, Math.ceil(Math.log2(Math.max(2, this.psi))));
    const rng = makeRng(this.seed);
    this.trees = [];
    for (let t = 0; t < this.nTrees; t++) {
      const indices = rng.sampleIndices(n, this.psi, false);
      const subset = indices.map((i) => X[i]);
      const local = subset.map((_, i) => i);
      this.trees.push(buildTree(subset, local, 0, depthLimit, rng, dim));
    }
    return this.finishFit(X);
  }

  score(X) {
    if (this.trees.length === 0) throw new Error("IsolationForest not fitted");
    this.checkInput(X);
    const normalizer = averagePathLength(this.psi) || 1;
    return X.map((x) => {
      let total = 0;
      for (const tree of this.trees) total += pathLength(tree, x);
      const meanPath = total / this.trees.length;
      return Math.pow(2, -meanPath / normalizer);
    });
  }

  meanPathLengths(X) {
    this.checkInput(X);
    return X.map((x) => {
      let total = 0;
      for (const tree of this.trees) total += pathLength(tree, x);
      return total / this.trees.length;
    });
  }

  forestStats() {
    let nodes = 0;
    let depth = 0;
    for (const tree of this.trees) {
      nodes += countNodes(tree);
      depth += treeDepth(tree);
    }
    const count = Math.max(1, this.trees.length);
    return {
      trees: this.trees.length,
      psi: this.psi,
      meanNodes: nodes / count,
      meanDepth: depth / count,
    };
  }

  toJSON() {
    return {
      type: "IsolationForest",
      contamination: this.contamination,
      nTrees: this.nTrees,
      subsample: this.subsample,
      maxDepth: this.maxDepth,
      seed: this.seed,
      dim: this.dim,
      psi: this.psi,
      threshold: this.threshold,
      trainScores: this.trainScores,
      trees: this.trees,
    };
  }

  static fromJSON(data) {
    const model = new IsolationForest(data);
    model.dim = data.dim;
    model.psi = data.psi;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.trees = data.trees;
    model.fitted = true;
    return model;
  }
}

// Extended isolation forest: splits are random hyperplanes, which removes
// the axis-aligned bias and the ghost score artifacts near dense regions.
function buildExtendedTree(X, indices, depth, maxDepth, rng, dim, extension) {
  if (indices.length <= 1 || depth >= maxDepth) {
    return { leaf: true, size: indices.length };
  }
  const active = Math.min(dim, extension + 1);
  const features = rng.sampleIndices(dim, active, false);
  const normal = new Array(dim).fill(0);
  for (const j of features) normal[j] = rng.gaussian();
  let minProj = Infinity;
  let maxProj = -Infinity;
  const projections = new Map();
  for (const i of indices) {
    let proj = 0;
    for (const j of features) proj += normal[j] * X[i][j];
    projections.set(i, proj);
    if (proj < minProj) minProj = proj;
    if (proj > maxProj) maxProj = proj;
  }
  if (maxProj <= minProj) return { leaf: true, size: indices.length };
  const split = rng.range(minProj, maxProj);
  const left = [];
  const right = [];
  for (const i of indices) {
    if (projections.get(i) < split) left.push(i);
    else right.push(i);
  }
  if (left.length === 0 || right.length === 0) {
    return { leaf: true, size: indices.length };
  }
  return {
    leaf: false,
    normal,
    split,
    size: indices.length,
    left: buildExtendedTree(X, left, depth + 1, maxDepth, rng, dim, extension),
    right: buildExtendedTree(X, right, depth + 1, maxDepth, rng, dim, extension),
  };
}

function extendedPathLength(node, x, depth = 0) {
  if (node.leaf) return depth + averagePathLength(node.size);
  let proj = 0;
  for (let j = 0; j < x.length; j++) proj += node.normal[j] * x[j];
  if (proj < node.split) return extendedPathLength(node.left, x, depth + 1);
  return extendedPathLength(node.right, x, depth + 1);
}

export class ExtendedIsolationForest extends BaseDetector {
  constructor(options = {}) {
    super(options);
    this.nTrees = options.nTrees ?? 100;
    this.subsample = options.subsample ?? 256;
    this.extensionLevel = options.extensionLevel ?? null;
    this.seed = options.seed ?? 42;
    this.trees = [];
    this.psi = 0;
  }

  fit(X) {
    const { n, dim } = assertMatrix(X);
    this.dim = dim;
    this.psi = Math.min(this.subsample, n);
    const extension = this.extensionLevel ?? Math.max(0, dim - 1);
    const depthLimit = Math.max(1, Math.ceil(Math.log2(Math.max(2, this.psi))));
    const rng = makeRng(this.seed);
    this.trees = [];
    for (let t = 0; t < this.nTrees; t++) {
      const indices = rng.sampleIndices(n, this.psi, false);
      const subset = indices.map((i) => X[i]);
      const local = subset.map((_, i) => i);
      this.trees.push(
        buildExtendedTree(subset, local, 0, depthLimit, rng, dim, extension),
      );
    }
    return this.finishFit(X);
  }

  score(X) {
    if (this.trees.length === 0) {
      throw new Error("ExtendedIsolationForest not fitted");
    }
    this.checkInput(X);
    const normalizer = averagePathLength(this.psi) || 1;
    return X.map((x) => {
      let total = 0;
      for (const tree of this.trees) total += extendedPathLength(tree, x);
      return Math.pow(2, -(total / this.trees.length) / normalizer);
    });
  }

  toJSON() {
    return {
      type: "ExtendedIsolationForest",
      contamination: this.contamination,
      nTrees: this.nTrees,
      subsample: this.subsample,
      extensionLevel: this.extensionLevel,
      seed: this.seed,
      dim: this.dim,
      psi: this.psi,
      threshold: this.threshold,
      trainScores: this.trainScores,
      trees: this.trees,
    };
  }

  static fromJSON(data) {
    const model = new ExtendedIsolationForest(data);
    model.dim = data.dim;
    model.psi = data.psi;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.trees = data.trees;
    model.fitted = true;
    return model;
  }
}

// Half-space style random partition scoring used as a cheap baseline:
// score grows when a point repeatedly lands in near-empty cells.
export class RandomPartitionScorer extends BaseDetector {
  constructor(options = {}) {
    super(options);
    this.nPartitions = options.nPartitions ?? 50;
    this.maxDepth = options.maxDepth ?? 8;
    this.seed = options.seed ?? 7;
    this.partitions = [];
    this.ranges = null;
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    this.ranges = featureRanges(X);
    const rng = makeRng(this.seed);
    this.partitions = [];
    for (let p = 0; p < this.nPartitions; p++) {
      const cuts = [];
      for (let d = 0; d < this.maxDepth; d++) {
        const feature = rng.int(0, dim);
        const low = this.ranges.mins[feature];
        const high = this.ranges.maxs[feature];
        cuts.push({ feature, value: rng.range(low, high) });
      }
      const counts = new Map();
      for (const x of X) {
        const key = this.cellKey(cuts, x);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      this.partitions.push({ cuts, counts: [...counts.entries()], total: X.length });
    }
    return this.finishFit(X);
  }

  cellKey(cuts, x) {
    let key = "";
    for (const cut of cuts) key += x[cut.feature] < cut.value ? "0" : "1";
    return key;
  }

  score(X) {
    this.checkInput(X);
    return X.map((x) => {
      let total = 0;
      for (const partition of this.partitions) {
        const counts = new Map(partition.counts);
        const count = counts.get(this.cellKey(partition.cuts, x)) ?? 0;
        total += -Math.log((count + 1) / (partition.total + 2));
      }
      return total / this.partitions.length;
    });
  }

  toJSON() {
    return {
      type: "RandomPartitionScorer",
      contamination: this.contamination,
      nPartitions: this.nPartitions,
      maxDepth: this.maxDepth,
      seed: this.seed,
      dim: this.dim,
      ranges: this.ranges,
      partitions: this.partitions,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new RandomPartitionScorer(data);
    model.dim = data.dim;
    model.ranges = data.ranges;
    model.partitions = data.partitions;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}
