import { ensureRng } from "./rng.mjs";
import { Tensor, solveLinearSystem, covarianceMatrix } from "./tensor.mjs";
import { sigmoidScalar } from "./activations.mjs";

function checkMatrix(X, y = null) {
  if (!Array.isArray(X) || X.length === 0 || !Array.isArray(X[0])) {
    throw new RangeError("X must be a non-empty 2D array");
  }
  const width = X[0].length;
  for (const row of X) if (row.length !== width) throw new RangeError("ragged X");
  if (y !== null && y.length !== X.length) throw new RangeError("X/y length mismatch");
  return width;
}
function euclidean(a, b) {
  let sum = 0;
  for (let j = 0; j < a.length; j++) sum += (a[j] - b[j]) ** 2;
  return Math.sqrt(sum);
}
function squaredDistance(a, b) {
  let sum = 0;
  for (let j = 0; j < a.length; j++) sum += (a[j] - b[j]) ** 2;
  return sum;
}
export class KMeans {
  constructor(k = 3, options = {}) {
    if (k < 1) throw new RangeError("k must be positive");
    this.k = k;
    this.maxIterations = options.maxIterations ?? 100;
    this.tolerance = options.tolerance ?? 1e-6;
    this.seed = options.seed ?? 42;
    this.nInit = options.nInit ?? 4;
    this.centroids = null;
    this.labels = null;
    this.inertia = null;
    this.iterations = 0;
  }
  initCentroids(X, rng) {
    const centroids = [Array.from(X[rng.int(0, X.length)])];
    while (centroids.length < this.k) {
      const distances = X.map((row) => {
        let best = Infinity;
        for (const centroid of centroids) best = Math.min(best, squaredDistance(row, centroid));
        return best;
      });
      const total = distances.reduce((a, b) => a + b, 0);
      if (total === 0) {
        centroids.push(Array.from(X[rng.int(0, X.length)]));
        continue;
      }
      let r = rng.next() * total;
      let picked = X.length - 1;
      for (let i = 0; i < distances.length; i++) {
        r -= distances[i];
        if (r <= 0) {
          picked = i;
          break;
        }
      }
      centroids.push(Array.from(X[picked]));
    }
    return centroids;
  }
  runOnce(X, rng) {
    let centroids = this.initCentroids(X, rng);
    const features = X[0].length;
    let labels = new Array(X.length).fill(0);
    let iterations = 0;
    for (let iter = 0; iter < this.maxIterations; iter++) {
      iterations = iter + 1;
      labels = X.map((row) => {
        let best = 0;
        let bestDistance = Infinity;
        centroids.forEach((centroid, index) => {
          const distance = squaredDistance(row, centroid);
          if (distance < bestDistance) {
            bestDistance = distance;
            best = index;
          }
        });
        return best;
      });
      const sums = centroids.map(() => new Array(features).fill(0));
      const counts = new Array(this.k).fill(0);
      X.forEach((row, i) => {
        counts[labels[i]] += 1;
        for (let j = 0; j < features; j++) sums[labels[i]][j] += row[j];
      });
      const next = centroids.map((centroid, index) => {
        if (counts[index] === 0) return Array.from(X[rng.int(0, X.length)]);
        return sums[index].map((v) => v / counts[index]);
      });
      let shift = 0;
      for (let c = 0; c < this.k; c++) shift += euclidean(centroids[c], next[c]);
      centroids = next;
      if (shift < this.tolerance) break;
    }
    let inertia = 0;
    X.forEach((row, i) => {
      inertia += squaredDistance(row, centroids[labels[i]]);
    });
    return { centroids, labels, inertia, iterations };
  }
  fit(X) {
    checkMatrix(X);
    if (this.k > X.length) throw new RangeError("k cannot exceed sample count");
    const rng = ensureRng(this.seed);
    let best = null;
    for (let init = 0; init < this.nInit; init++) {
      const result = this.runOnce(X, rng.fork(`init-${init}`));
      if (best === null || result.inertia < best.inertia) best = result;
    }
    this.centroids = best.centroids;
    this.labels = best.labels;
    this.inertia = best.inertia;
    this.iterations = best.iterations;
    return this;
  }
  predict(X) {
    if (!this.centroids) throw new Error("KMeans is not fitted");
    return X.map((row) => {
      let best = 0;
      let bestDistance = Infinity;
      this.centroids.forEach((centroid, index) => {
        const distance = squaredDistance(row, centroid);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      return best;
    });
  }
  fitPredict(X) {
    return this.fit(X).labels;
  }
  transform(X) {
    if (!this.centroids) throw new Error("KMeans is not fitted");
    return X.map((row) => this.centroids.map((centroid) => euclidean(row, centroid)));
  }
}
export class LinearRegression {
  constructor(options = {}) {
    this.fitIntercept = options.fitIntercept ?? true;
    this.ridge = options.ridge ?? 0;
    this.coefficients = null;
    this.intercept = 0;
  }
  fit(X, y) {
    const features = checkMatrix(X, y);
    const design = X.map((row) => (this.fitIntercept ? [1, ...row] : [...row]));
    const width = features + (this.fitIntercept ? 1 : 0);
    const xtx = Array.from({ length: width }, () => new Array(width).fill(0));
    const xty = new Array(width).fill(0);
    design.forEach((row, i) => {
      for (let a = 0; a < width; a++) {
        xty[a] += row[a] * y[i];
        for (let b = 0; b < width; b++) xtx[a][b] += row[a] * row[b];
      }
    });
    for (let a = 0; a < width; a++) {
      const penalize = this.fitIntercept && a === 0 ? 0 : this.ridge;
      xtx[a][a] += penalize + 1e-12;
    }
    const solution = solveLinearSystem(Tensor.from(xtx), Tensor.from(xty));
    if (this.fitIntercept) {
      this.intercept = solution.data[0];
      this.coefficients = Array.from(solution.data.slice(1));
    } else {
      this.intercept = 0;
      this.coefficients = Array.from(solution.data);
    }
    return this;
  }
  predict(X) {
    if (!this.coefficients) throw new Error("LinearRegression is not fitted");
    return X.map((row) => {
      let sum = this.intercept;
      for (let j = 0; j < row.length; j++) sum += row[j] * this.coefficients[j];
      return sum;
    });
  }
  score(X, y) {
    const predictions = this.predict(X);
    const mean = y.reduce((a, b) => a + b, 0) / y.length;
    let residual = 0;
    let total = 0;
    y.forEach((value, i) => {
      residual += (value - predictions[i]) ** 2;
      total += (value - mean) ** 2;
    });
    return total === 0 ? 0 : 1 - residual / total;
  }
}
export class GradientDescentRegressor {
  constructor(options = {}) {
    this.lr = options.lr ?? 0.05;
    this.epochs = options.epochs ?? 500;
    this.l2 = options.l2 ?? 0;
    this.seed = options.seed ?? 42;
    this.coefficients = null;
    this.intercept = 0;
    this.history = [];
  }
  fit(X, y) {
    const features = checkMatrix(X, y);
    const rng = ensureRng(this.seed);
    this.coefficients = Array.from({ length: features }, () => rng.gaussian(0, 0.01));
    this.intercept = 0;
    this.history = [];
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      const gradW = new Array(features).fill(0);
      let gradB = 0;
      let loss = 0;
      X.forEach((row, i) => {
        let pred = this.intercept;
        for (let j = 0; j < features; j++) pred += row[j] * this.coefficients[j];
        const err = pred - y[i];
        loss += err * err;
        gradB += (2 * err) / X.length;
        for (let j = 0; j < features; j++) gradW[j] += (2 * err * row[j]) / X.length;
      });
      for (let j = 0; j < features; j++) {
        gradW[j] += this.l2 * this.coefficients[j];
        this.coefficients[j] -= this.lr * gradW[j];
      }
      this.intercept -= this.lr * gradB;
      this.history.push(loss / X.length);
    }
    return this;
  }
  predict(X) {
    if (!this.coefficients) throw new Error("model is not fitted");
    return X.map((row) => {
      let sum = this.intercept;
      row.forEach((v, j) => {
        sum += v * this.coefficients[j];
      });
      return sum;
    });
  }
}
export class LogisticRegression {
  constructor(options = {}) {
    this.lr = options.lr ?? 0.1;
    this.epochs = options.epochs ?? 500;
    this.l2 = options.l2 ?? 0.001;
    this.seed = options.seed ?? 42;
    this.classes = null;
    this.weights = null;
    this.biases = null;
    this.history = [];
  }
  fit(X, y) {
    const features = checkMatrix(X, y);
    this.classes = [...new Set(y)].sort((a, b) => a - b);
    const classIndex = new Map(this.classes.map((c, i) => [c, i]));
    const rng = ensureRng(this.seed);
    const k = this.classes.length;
    this.weights = Array.from({ length: k }, () => (
      Array.from({ length: features }, () => rng.gaussian(0, 0.01))
    ));
    this.biases = new Array(k).fill(0);
    this.history = [];
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      const gradW = Array.from({ length: k }, () => new Array(features).fill(0));
      const gradB = new Array(k).fill(0);
      let loss = 0;
      X.forEach((row, i) => {
        const logits = this.weights.map((weights, c) => {
          let sum = this.biases[c];
          for (let j = 0; j < features; j++) sum += row[j] * weights[j];
          return sum;
        });
        const max = Math.max(...logits);
        const exps = logits.map((v) => Math.exp(v - max));
        const sumExp = exps.reduce((a, b) => a + b, 0);
        const probs = exps.map((v) => v / sumExp);
        const target = classIndex.get(y[i]);
        loss -= Math.log(Math.max(1e-15, probs[target]));
        for (let c = 0; c < k; c++) {
          const delta = (probs[c] - (c === target ? 1 : 0)) / X.length;
          gradB[c] += delta;
          for (let j = 0; j < features; j++) gradW[c][j] += delta * row[j];
        }
      });
      for (let c = 0; c < k; c++) {
        this.biases[c] -= this.lr * gradB[c];
        for (let j = 0; j < features; j++) {
          this.weights[c][j] -= this.lr * (gradW[c][j] + this.l2 * this.weights[c][j]);
        }
      }
      this.history.push(loss / X.length);
    }
    return this;
  }
  predictProba(X) {
    if (!this.weights) throw new Error("LogisticRegression is not fitted");
    return X.map((row) => {
      const logits = this.weights.map((weights, c) => {
        let sum = this.biases[c];
        row.forEach((v, j) => {
          sum += v * weights[j];
        });
        return sum;
      });
      const max = Math.max(...logits);
      const exps = logits.map((v) => Math.exp(v - max));
      const sum = exps.reduce((a, b) => a + b, 0);
      return exps.map((v) => v / sum);
    });
  }
  predict(X) {
    return this.predictProba(X).map((probs) => {
      let best = 0;
      probs.forEach((p, i) => {
        if (p > probs[best]) best = i;
      });
      return this.classes[best];
    });
  }
  decisionFunction(X) {
    if (this.classes.length !== 2) throw new RangeError("decisionFunction needs binary classes");
    return X.map((row) => {
      const score = (c) => {
        let sum = this.biases[c];
        row.forEach((v, j) => {
          sum += v * this.weights[c][j];
        });
        return sum;
      };
      return sigmoidScalar(score(1) - score(0));
    });
  }
}
function giniImpurity(counts, total) {
  let sum = 0;
  for (const count of counts.values()) {
    const p = count / total;
    sum += p * p;
  }
  return 1 - sum;
}
function entropyImpurity(counts, total) {
  let sum = 0;
  for (const count of counts.values()) {
    if (count === 0) continue;
    const p = count / total;
    sum -= p * Math.log2(p);
  }
  return sum;
}
function majorityLabel(y, indices) {
  const counts = new Map();
  for (const i of indices) counts.set(y[i], (counts.get(y[i]) ?? 0) + 1);
  let best = null;
  let bestCount = -1;
  for (const [label, count] of counts) {
    if (count > bestCount) {
      best = label;
      bestCount = count;
    }
  }
  return { label: best, counts };
}
export class DecisionTreeClassifier {
  constructor(options = {}) {
    this.maxDepth = options.maxDepth ?? 8;
    this.minSamplesSplit = options.minSamplesSplit ?? 2;
    this.minSamplesLeaf = options.minSamplesLeaf ?? 1;
    this.criterion = options.criterion ?? "gini";
    this.maxFeatures = options.maxFeatures ?? null;
    this.seed = options.seed ?? 42;
    this.root = null;
    this.classes = null;
    this.featureImportances = null;
  }
  impurity(counts, total) {
    return this.criterion === "entropy" ? entropyImpurity(counts, total) : giniImpurity(counts, total);
  }
  fit(X, y) {
    const features = checkMatrix(X, y);
    this.classes = [...new Set(y)].sort((a, b) => a - b);
    this.featureImportances = new Array(features).fill(0);
    const rng = ensureRng(this.seed);
    const build = (indices, depth) => {
      const { label, counts } = majorityLabel(y, indices);
      const node = { label, counts: Object.fromEntries(counts), samples: indices.length, depth };
      if (counts.size === 1 || depth >= this.maxDepth || indices.length < this.minSamplesSplit) {
        node.leaf = true;
        return node;
      }
      let candidateFeatures = Array.from({ length: features }, (_, j) => j);
      if (this.maxFeatures !== null) {
        const count = typeof this.maxFeatures === "number" && this.maxFeatures < 1
          ? Math.max(1, Math.floor(features * this.maxFeatures))
          : Math.min(features, this.maxFeatures);
        candidateFeatures = rng.sample(candidateFeatures, count);
      }
      const parentImpurity = this.impurity(counts, indices.length);
      let best = null;
      for (const feature of candidateFeatures) {
        const sorted = [...indices].sort((a, b) => X[a][feature] - X[b][feature]);
        const leftCounts = new Map();
        const rightCounts = new Map(counts);
        for (let pos = 0; pos < sorted.length - 1; pos++) {
          const index = sorted[pos];
          leftCounts.set(y[index], (leftCounts.get(y[index]) ?? 0) + 1);
          rightCounts.set(y[index], rightCounts.get(y[index]) - 1);
          if (X[sorted[pos]][feature] === X[sorted[pos + 1]][feature]) continue;
          const leftSize = pos + 1;
          const rightSize = sorted.length - leftSize;
          if (leftSize < this.minSamplesLeaf || rightSize < this.minSamplesLeaf) continue;
          const weighted = (leftSize / indices.length) * this.impurity(leftCounts, leftSize)
            + (rightSize / indices.length) * this.impurity(rightCounts, rightSize);
          const gain = parentImpurity - weighted;
          if (best === null || gain > best.gain) {
            best = {
              feature,
              threshold: (X[sorted[pos]][feature] + X[sorted[pos + 1]][feature]) / 2,
              gain,
              left: sorted.slice(0, leftSize),
              right: sorted.slice(leftSize),
            };
          }
        }
      }
      if (best === null || best.gain <= 1e-12) {
        node.leaf = true;
        return node;
      }
      this.featureImportances[best.feature] += best.gain * indices.length;
      node.leaf = false;
      node.feature = best.feature;
      node.threshold = best.threshold;
      node.gain = best.gain;
      node.left = build(best.left, depth + 1);
      node.right = build(best.right, depth + 1);
      return node;
    };
    this.root = build(X.map((_, i) => i), 0);
    const totalImportance = this.featureImportances.reduce((a, b) => a + b, 0);
    if (totalImportance > 0) {
      this.featureImportances = this.featureImportances.map((v) => v / totalImportance);
    }
    return this;
  }
  predictOne(row) {
    if (!this.root) throw new Error("tree is not fitted");
    let node = this.root;
    while (!node.leaf) node = row[node.feature] <= node.threshold ? node.left : node.right;
    return node.label;
  }
  predict(X) {
    return X.map((row) => this.predictOne(row));
  }
  predictProba(X) {
    return X.map((row) => {
      let node = this.root;
      while (!node.leaf) node = row[node.feature] <= node.threshold ? node.left : node.right;
      return this.classes.map((label) => (node.counts[label] ?? 0) / node.samples);
    });
  }
  depth(node = this.root) {
    if (!node || node.leaf) return 0;
    return 1 + Math.max(this.depth(node.left), this.depth(node.right));
  }
  countLeaves(node = this.root) {
    if (!node) return 0;
    if (node.leaf) return 1;
    return this.countLeaves(node.left) + this.countLeaves(node.right);
  }
}
export class DecisionTreeRegressor {
  constructor(options = {}) {
    this.maxDepth = options.maxDepth ?? 8;
    this.minSamplesSplit = options.minSamplesSplit ?? 2;
    this.minSamplesLeaf = options.minSamplesLeaf ?? 1;
    this.root = null;
  }
  fit(X, y) {
    const features = checkMatrix(X, y);
    const build = (indices, depth) => {
      const mean = indices.reduce((s, i) => s + y[i], 0) / indices.length;
      const node = { value: mean, samples: indices.length, depth };
      if (depth >= this.maxDepth || indices.length < this.minSamplesSplit) {
        node.leaf = true;
        return node;
      }
      let parentSse = 0;
      for (const i of indices) parentSse += (y[i] - mean) ** 2;
      if (parentSse === 0) {
        node.leaf = true;
        return node;
      }
      let best = null;
      for (let feature = 0; feature < features; feature++) {
        const sorted = [...indices].sort((a, b) => X[a][feature] - X[b][feature]);
        let leftSum = 0;
        let leftSq = 0;
        let totalSum = 0;
        let totalSq = 0;
        for (const i of sorted) {
          totalSum += y[i];
          totalSq += y[i] * y[i];
        }
        for (let pos = 0; pos < sorted.length - 1; pos++) {
          const value = y[sorted[pos]];
          leftSum += value;
          leftSq += value * value;
          if (X[sorted[pos]][feature] === X[sorted[pos + 1]][feature]) continue;
          const leftSize = pos + 1;
          const rightSize = sorted.length - leftSize;
          if (leftSize < this.minSamplesLeaf || rightSize < this.minSamplesLeaf) continue;
          const rightSum = totalSum - leftSum;
          const rightSq = totalSq - leftSq;
          const sse = leftSq - (leftSum * leftSum) / leftSize
            + rightSq - (rightSum * rightSum) / rightSize;
          if (best === null || sse < best.sse) {
            best = {
              feature,
              threshold: (X[sorted[pos]][feature] + X[sorted[pos + 1]][feature]) / 2,
              sse,
              left: sorted.slice(0, leftSize),
              right: sorted.slice(leftSize),
            };
          }
        }
      }
      if (best === null || best.sse >= parentSse - 1e-12) {
        node.leaf = true;
        return node;
      }
      node.leaf = false;
      node.feature = best.feature;
      node.threshold = best.threshold;
      node.left = build(best.left, depth + 1);
      node.right = build(best.right, depth + 1);
      return node;
    };
    this.root = build(X.map((_, i) => i), 0);
    return this;
  }
  predict(X) {
    if (!this.root) throw new Error("tree is not fitted");
    return X.map((row) => {
      let node = this.root;
      while (!node.leaf) node = row[node.feature] <= node.threshold ? node.left : node.right;
      return node.value;
    });
  }
}
export class RandomForestClassifier {
  constructor(options = {}) {
    this.nEstimators = options.nEstimators ?? 25;
    this.maxDepth = options.maxDepth ?? 10;
    this.minSamplesLeaf = options.minSamplesLeaf ?? 1;
    this.maxFeatures = options.maxFeatures ?? "sqrt";
    this.seed = options.seed ?? 42;
    this.bootstrap = options.bootstrap ?? true;
    this.trees = [];
    this.classes = null;
    this.featureImportances = null;
    this.oobScore = null;
  }
  fit(X, y) {
    const features = checkMatrix(X, y);
    this.classes = [...new Set(y)].sort((a, b) => a - b);
    const rng = ensureRng(this.seed);
    const maxFeatures = this.maxFeatures === "sqrt"
      ? Math.max(1, Math.floor(Math.sqrt(features)))
      : this.maxFeatures;
    this.trees = [];
    this.featureImportances = new Array(features).fill(0);
    const oobVotes = X.map(() => new Map());
    for (let t = 0; t < this.nEstimators; t++) {
      const treeRng = rng.fork(`tree-${t}`);
      const indices = this.bootstrap
        ? Array.from({ length: X.length }, () => treeRng.int(0, X.length))
        : X.map((_, i) => i);
      const inBag = new Set(indices);
      const tree = new DecisionTreeClassifier({
        maxDepth: this.maxDepth,
        minSamplesLeaf: this.minSamplesLeaf,
        maxFeatures,
        seed: treeRng.int(0, 1e9),
      });
      tree.fit(indices.map((i) => X[i]), indices.map((i) => y[i]));
      this.trees.push(tree);
      tree.featureImportances.forEach((value, j) => {
        this.featureImportances[j] += value / this.nEstimators;
      });
      if (this.bootstrap) {
        X.forEach((row, i) => {
          if (inBag.has(i)) return;
          const vote = tree.predictOne(row);
          oobVotes[i].set(vote, (oobVotes[i].get(vote) ?? 0) + 1);
        });
      }
    }
    let oobCorrect = 0;
    let oobTotal = 0;
    oobVotes.forEach((votes, i) => {
      if (votes.size === 0) return;
      let best = null;
      let bestCount = -1;
      for (const [label, count] of votes) {
        if (count > bestCount) {
          best = label;
          bestCount = count;
        }
      }
      oobTotal += 1;
      if (best === y[i]) oobCorrect += 1;
    });
    this.oobScore = oobTotal ? oobCorrect / oobTotal : null;
    return this;
  }
  predictProba(X) {
    if (!this.trees.length) throw new Error("forest is not fitted");
    const sums = X.map(() => new Array(this.classes.length).fill(0));
    for (const tree of this.trees) {
      const probs = tree.predictProba(X);
      probs.forEach((row, i) => {
        row.forEach((p, c) => {
          const classIndex = this.classes.indexOf(tree.classes[c]);
          sums[i][classIndex] += p / this.trees.length;
        });
      });
    }
    return sums;
  }
  predict(X) {
    return this.predictProba(X).map((probs) => {
      let best = 0;
      probs.forEach((p, i) => {
        if (p > probs[best]) best = i;
      });
      return this.classes[best];
    });
  }
}
export function jacobiEigen(symmetricMatrix, options = {}) {
  const n = symmetricMatrix.length;
  const a = symmetricMatrix.map((row) => Array.from(row));
  const vectors = Array.from({ length: n }, (_, i) => {
    const row = new Array(n).fill(0);
    row[i] = 1;
    return row;
  });
  const maxSweeps = options.maxSweeps ?? 100;
  const tolerance = options.tolerance ?? 1e-12;
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let offDiagonal = 0;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) offDiagonal += a[p][q] * a[p][q];
    }
    if (Math.sqrt(offDiagonal) < tolerance) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = vectors[k][p];
          const vkq = vectors[k][q];
          vectors[k][p] = c * vkp - s * vkq;
          vectors[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const pairs = Array.from({ length: n }, (_, i) => ({
    value: a[i][i],
    vector: vectors.map((row) => row[i]),
  }));
  pairs.sort((x, y) => y.value - x.value);
  return {
    values: pairs.map((p) => p.value),
    vectors: pairs.map((p) => p.vector),
  };
}
export class PCA {
  constructor(nComponents = 2) {
    this.nComponents = nComponents;
    this.mean = null;
    this.components = null;
    this.explainedVariance = null;
    this.explainedVarianceRatio = null;
  }
  fit(X) {
    const features = checkMatrix(X);
    if (this.nComponents > features) throw new RangeError("nComponents exceeds features");
    this.mean = new Array(features).fill(0);
    for (const row of X) for (let j = 0; j < features; j++) this.mean[j] += row[j];
    for (let j = 0; j < features; j++) this.mean[j] /= X.length;
    const covariance = covarianceMatrix(X).toArray();
    const eigen = jacobiEigen(covariance);
    this.components = eigen.vectors.slice(0, this.nComponents);
    this.explainedVariance = eigen.values.slice(0, this.nComponents);
    const total = eigen.values.reduce((sum, v) => sum + Math.max(0, v), 0);
    this.explainedVarianceRatio = this.explainedVariance.map((v) => (total ? Math.max(0, v) / total : 0));
    this.allEigenvalues = eigen.values;
    return this;
  }
  transform(X) {
    if (!this.components) throw new Error("PCA is not fitted");
    return X.map((row) => this.components.map((component) => {
      let sum = 0;
      for (let j = 0; j < row.length; j++) sum += (row[j] - this.mean[j]) * component[j];
      return sum;
    }));
  }
  fitTransform(X) {
    return this.fit(X).transform(X);
  }
  inverseTransform(Z) {
    if (!this.components) throw new Error("PCA is not fitted");
    return Z.map((row) => {
      const out = Array.from(this.mean);
      row.forEach((value, c) => {
        for (let j = 0; j < out.length; j++) out[j] += value * this.components[c][j];
      });
      return out;
    });
  }
  reconstructionError(X) {
    const reconstructed = this.inverseTransform(this.transform(X));
    let total = 0;
    X.forEach((row, i) => {
      row.forEach((value, j) => {
        total += (value - reconstructed[i][j]) ** 2;
      });
    });
    return total / X.length;
  }
}
export class KNearestNeighbors {
  constructor(k = 5, options = {}) {
    this.k = k;
    this.weights = options.weights ?? "uniform";
    this.trainX = null;
    this.trainY = null;
    this.classes = null;
  }
  fit(X, y) {
    checkMatrix(X, y);
    this.trainX = X.map((row) => Array.from(row));
    this.trainY = Array.from(y);
    this.classes = [...new Set(y)].sort((a, b) => a - b);
    return this;
  }
  neighbors(row) {
    const distances = this.trainX.map((trainRow, index) => ({
      index,
      distance: euclidean(row, trainRow),
    }));
    distances.sort((a, b) => a.distance - b.distance);
    return distances.slice(0, Math.min(this.k, distances.length));
  }
  predict(X) {
    if (!this.trainX) throw new Error("KNN is not fitted");
    return X.map((row) => {
      const votes = new Map();
      for (const neighbor of this.neighbors(row)) {
        const label = this.trainY[neighbor.index];
        const weight = this.weights === "distance" ? 1 / (neighbor.distance + 1e-9) : 1;
        votes.set(label, (votes.get(label) ?? 0) + weight);
      }
      let best = null;
      let bestVote = -Infinity;
      for (const [label, vote] of votes) {
        if (vote > bestVote) {
          best = label;
          bestVote = vote;
        }
      }
      return best;
    });
  }
  predictProba(X) {
    return X.map((row) => {
      const votes = new Array(this.classes.length).fill(0);
      let total = 0;
      for (const neighbor of this.neighbors(row)) {
        const weight = this.weights === "distance" ? 1 / (neighbor.distance + 1e-9) : 1;
        votes[this.classes.indexOf(this.trainY[neighbor.index])] += weight;
        total += weight;
      }
      return votes.map((v) => v / total);
    });
  }
}
export class GaussianNaiveBayes {
  constructor(options = {}) {
    this.varSmoothing = options.varSmoothing ?? 1e-9;
    this.classes = null;
    this.priors = null;
    this.means = null;
    this.variances = null;
  }
  fit(X, y) {
    const features = checkMatrix(X, y);
    this.classes = [...new Set(y)].sort((a, b) => a - b);
    this.priors = [];
    this.means = [];
    this.variances = [];
    for (const label of this.classes) {
      const rows = X.filter((_, i) => y[i] === label);
      this.priors.push(rows.length / X.length);
      const mean = new Array(features).fill(0);
      for (const row of rows) for (let j = 0; j < features; j++) mean[j] += row[j];
      for (let j = 0; j < features; j++) mean[j] /= rows.length;
      const variance = new Array(features).fill(0);
      for (const row of rows) {
        for (let j = 0; j < features; j++) variance[j] += (row[j] - mean[j]) ** 2;
      }
      for (let j = 0; j < features; j++) variance[j] = variance[j] / rows.length + this.varSmoothing;
      this.means.push(mean);
      this.variances.push(variance);
    }
    return this;
  }
  jointLogLikelihood(X) {
    if (!this.classes) throw new Error("GaussianNB is not fitted");
    return X.map((row) => this.classes.map((label, c) => {
      let logProb = Math.log(this.priors[c]);
      for (let j = 0; j < row.length; j++) {
        const variance = this.variances[c][j];
        logProb += -0.5 * Math.log(2 * Math.PI * variance)
          - ((row[j] - this.means[c][j]) ** 2) / (2 * variance);
      }
      void label;
      return logProb;
    }));
  }
  predict(X) {
    return this.jointLogLikelihood(X).map((scores) => {
      let best = 0;
      scores.forEach((score, i) => {
        if (score > scores[best]) best = i;
      });
      return this.classes[best];
    });
  }
  predictProba(X) {
    return this.jointLogLikelihood(X).map((scores) => {
      const max = Math.max(...scores);
      const exps = scores.map((s) => Math.exp(s - max));
      const sum = exps.reduce((a, b) => a + b, 0);
      return exps.map((v) => v / sum);
    });
  }
}
