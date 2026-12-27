import { createRNG } from "./rng.mjs";
import { euclidean, pairwiseDistances, squaredEuclidean, validateDataset } from "./linalg.mjs";
import { KMeans } from "./kmeans.mjs";
const LINKAGES = ["single", "complete", "average", "weighted", "ward", "centroid", "median"];
export class AgglomerativeClustering {
  constructor(options = {}) {
    this.k = options.k ?? options.nClusters ?? 3;
    this.linkage = options.linkage ?? "ward";
    this.metric = options.metric ?? "euclidean";
    this.distanceThreshold = options.distanceThreshold ?? null;
    if (!LINKAGES.includes(this.linkage)) throw new RangeError(`unknown linkage ${this.linkage}`);
    if (this.linkage === "ward" && this.metric !== "euclidean") throw new RangeError("ward linkage requires euclidean metric");
  }
  fit(data) {
    validateDataset(data);
    const n = data.length;
    if (this.distanceThreshold === null && (this.k < 1 || this.k > n)) throw new RangeError("k out of range");
    const baseDistances = pairwiseDistances(data, null, this.metric);
    let clusters = data.map((row, index) => ({
      id: index,
      members: [index],
      centroid: [...row],
      size: 1,
    }));
    const clusterDistance = new Map();
    const key = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const value = this.linkage === "ward" ? 0.5 * baseDistances[i][j] ** 2 : baseDistances[i][j];
        clusterDistance.set(key(i, j), value);
      }
    }
    this.merges_ = [];
    this.children_ = [];
    let nextId = n;
    const targetClusters = this.distanceThreshold === null ? this.k : 1;
    while (clusters.length > targetClusters) {
      let bestPair = null;
      let bestDistance = Infinity;
      for (let i = 0; i < clusters.length; i++) {
        for (let j = i + 1; j < clusters.length; j++) {
          const distance = clusterDistance.get(key(clusters[i].id, clusters[j].id));
          if (distance < bestDistance) {
            bestDistance = distance;
            bestPair = [i, j];
          }
        }
      }
      const reportDistance = this.linkage === "ward" ? Math.sqrt(2 * Math.max(0, bestDistance)) : bestDistance;
      if (this.distanceThreshold !== null && reportDistance > this.distanceThreshold) break;
      const [leftIndex, rightIndex] = bestPair;
      const left = clusters[leftIndex];
      const right = clusters[rightIndex];
      const mergedMembers = [...left.members, ...right.members];
      const mergedCentroid = left.centroid.map((value, dimension) => (value * left.size + right.centroid[dimension] * right.size) / (left.size + right.size));
      const merged = { id: nextId, members: mergedMembers, centroid: mergedCentroid, size: mergedMembers.length };
      this.merges_.push({
        id: nextId,
        left: left.id,
        right: right.id,
        distance: reportDistance,
        rawDistance: bestDistance,
        size: merged.size,
        members: [...mergedMembers],
      });
      this.children_.push([left.id, right.id]);
      const remaining = clusters.filter((_, index) => index !== leftIndex && index !== rightIndex);
      for (const other of remaining) {
        const distanceLeft = clusterDistance.get(key(left.id, other.id));
        const distanceRight = clusterDistance.get(key(right.id, other.id));
        const updated = this.lanceWilliams(distanceLeft, distanceRight, bestDistance, left.size, right.size, other.size, merged, other);
        clusterDistance.set(key(nextId, other.id), updated);
      }
      clusters = [...remaining, merged];
      nextId++;
    }
    this.clusters_ = clusters;
    this.labels_ = new Array(n);
    clusters.forEach((cluster, label) => cluster.members.forEach((index) => {
      this.labels_[index] = label;
    }));
    this.nClusters_ = clusters.length;
    this.clusterCenters_ = clusters.map((cluster) => [...cluster.centroid]);
    this.distances_ = this.merges_.map((merge) => merge.distance);
    return this;
  }
  lanceWilliams(distanceLeft, distanceRight, distanceMerged, sizeLeft, sizeRight, sizeOther, merged, other) {
    switch (this.linkage) {
      case "single": return Math.min(distanceLeft, distanceRight);
      case "complete": return Math.max(distanceLeft, distanceRight);
      case "average": return (sizeLeft * distanceLeft + sizeRight * distanceRight) / (sizeLeft + sizeRight);
      case "weighted": return 0.5 * (distanceLeft + distanceRight);
      case "centroid": return euclidean(merged.centroid, other.centroid);
      case "median": {
        const medianCentroid = merged.centroid;
        return Math.max(0, 0.5 * distanceLeft + 0.5 * distanceRight - 0.25 * distanceMerged) || euclidean(medianCentroid, other.centroid);
      }
      case "ward": {
        const total = sizeLeft + sizeRight + sizeOther;
        return ((sizeLeft + sizeOther) * distanceLeft + (sizeRight + sizeOther) * distanceRight - sizeOther * distanceMerged) / total;
      }
      default: throw new RangeError("unsupported linkage");
    }
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
  linkageMatrix() {
    return this.merges_.map((merge) => [merge.left, merge.right, merge.distance, merge.size]);
  }
  dendrogram() {
    const nodes = new Map();
    const maxId = this.merges_.length ? Math.max(...this.merges_.map((merge) => merge.id)) : 0;
    const build = (id) => {
      if (nodes.has(id)) return nodes.get(id);
      const merge = this.merges_.find((candidate) => candidate.id === id);
      if (!merge) {
        const leaf = { id, height: 0, size: 1, members: [id], children: [] };
        nodes.set(id, leaf);
        return leaf;
      }
      const node = {
        id,
        height: merge.distance,
        size: merge.size,
        members: merge.members,
        children: [build(merge.left), build(merge.right)],
      };
      nodes.set(id, node);
      return node;
    };
    if (this.merges_.length === 0) return { id: 0, height: 0, size: 1, members: [0], children: [] };
    const roots = this.clusters_.map((cluster) => build(cluster.id));
    return roots.length === 1 ? roots[0] : { id: maxId + 1, height: Math.max(...roots.map((root) => root.height)), size: roots.reduce((sum, root) => sum + root.size, 0), members: roots.flatMap((root) => root.members), children: roots };
  }
  cutTree(options = {}) {
    const n = this.labels_.length;
    if (options.k !== undefined) {
      if (options.k < 1 || options.k > n) throw new RangeError("k out of range");
      const mergesToApply = n - options.k;
      return labelsFromMerges(n, this.merges_.slice(0, mergesToApply));
    }
    if (options.distanceThreshold !== undefined) {
      const merges = this.merges_.filter((merge) => merge.distance <= options.distanceThreshold);
      const prefix = [];
      for (const merge of this.merges_) {
        if (merge.distance > options.distanceThreshold) break;
        prefix.push(merge);
      }
      return labelsFromMerges(n, prefix.length ? prefix : merges.slice(0, 0));
    }
    return [...this.labels_];
  }
  copheneticDistances() {
    const n = this.labels_.length;
    const matrix = Array.from({ length: n }, () => new Array(n).fill(0));
    const assigned = new Set();
    for (const merge of this.merges_) {
      for (const i of merge.members) {
        for (const j of merge.members) {
          const pair = i < j ? `${i}:${j}` : `${j}:${i}`;
          if (i !== j && !assigned.has(pair)) {
            matrix[i][j] = merge.distance;
            matrix[j][i] = merge.distance;
            assigned.add(pair);
          }
        }
      }
    }
    return matrix;
  }
  copheneticCorrelation(data) {
    const original = pairwiseDistances(data, null, this.metric);
    const cophenetic = this.copheneticDistances();
    const x = [];
    const y = [];
    for (let i = 0; i < data.length; i++) {
      for (let j = i + 1; j < data.length; j++) {
        x.push(original[i][j]);
        y.push(cophenetic[i][j]);
      }
    }
    return pearson(x, y);
  }
  inconsistencyCoefficients(depth = 2) {
    return this.merges_.map((merge, index) => {
      const previous = this.merges_.slice(Math.max(0, index - depth), index).map((candidate) => candidate.distance);
      if (previous.length === 0) return 0;
      const meanValue = previous.reduce((a, b) => a + b, 0) / previous.length;
      const variance = previous.reduce((sum, value) => sum + (value - meanValue) ** 2, 0) / previous.length;
      const deviation = Math.sqrt(variance);
      return deviation === 0 ? 0 : (merge.distance - meanValue) / deviation;
    });
  }
  checkpoint() {
    return { type: "AgglomerativeClustering", version: 1, params: { k: this.k, linkage: this.linkage, metric: typeof this.metric === "string" ? this.metric : "euclidean", distanceThreshold: this.distanceThreshold }, labels: this.labels_, merges: this.merges_, clusterCenters: this.clusterCenters_, nClusters: this.nClusters_ };
  }
  toJSON() {
    return this.checkpoint();
  }
  static fromCheckpoint(checkpoint) {
    const model = new AgglomerativeClustering(checkpoint.params);
    model.labels_ = checkpoint.labels;
    model.merges_ = checkpoint.merges;
    model.clusterCenters_ = checkpoint.clusterCenters;
    model.nClusters_ = checkpoint.nClusters;
    model.clusters_ = [];
    return model;
  }
}
export function labelsFromMerges(n, merges) {
  const parent = Array.from({ length: n }, (_, index) => index);
  const idToRoot = new Map(Array.from({ length: n }, (_, index) => [index, index]));
  const members = new Map(Array.from({ length: n }, (_, index) => [index, [index]]));
  const find = (value) => {
    while (parent[value] !== value) value = parent[value];
    return value;
  };
  for (const merge of merges) {
    const leftMembers = members.get(merge.left) ?? [merge.left];
    const rightMembers = members.get(merge.right) ?? [merge.right];
    const rootLeft = find(leftMembers[0]);
    const rootRight = find(rightMembers[0]);
    if (rootLeft !== rootRight) parent[rootRight] = rootLeft;
    members.set(merge.id, [...leftMembers, ...rightMembers]);
    idToRoot.set(merge.id, find(leftMembers[0]));
  }
  const labelByRoot = new Map();
  return Array.from({ length: n }, (_, index) => {
    const root = find(index);
    if (!labelByRoot.has(root)) labelByRoot.set(root, labelByRoot.size);
    return labelByRoot.get(root);
  });
}
export function pearson(x, y) {
  const meanX = x.reduce((a, b) => a + b, 0) / x.length;
  const meanY = y.reduce((a, b) => a + b, 0) / y.length;
  let numerator = 0;
  let denomX = 0;
  let denomY = 0;
  x.forEach((value, index) => {
    numerator += (value - meanX) * (y[index] - meanY);
    denomX += (value - meanX) ** 2;
    denomY += (y[index] - meanY) ** 2;
  });
  return denomX === 0 || denomY === 0 ? 0 : numerator / Math.sqrt(denomX * denomY);
}
export class DivisiveClustering {
  constructor(options = {}) {
    this.k = options.k ?? 3;
    this.seed = options.seed ?? 42;
    this.method = options.method ?? "bisecting-kmeans";
  }
  fit(data) {
    validateDataset(data);
    let clusters = [data.map((_, index) => index)];
    this.splits_ = [];
    const rng = createRNG(this.seed);
    while (clusters.length < this.k) {
      let targetIndex = 0;
      let bestDiameter = -Infinity;
      clusters.forEach((indices, index) => {
        if (indices.length < 2) return;
        let diameter = 0;
        for (let i = 0; i < indices.length; i++) {
          for (let j = i + 1; j < indices.length; j++) diameter = Math.max(diameter, euclidean(data[indices[i]], data[indices[j]]));
        }
        if (diameter > bestDiameter) {
          bestDiameter = diameter;
          targetIndex = index;
        }
      });
      const target = clusters[targetIndex];
      if (target.length < 2) break;
      let left;
      let right;
      if (this.method === "diana") {
        const splinter = [this.mostDissimilar(data, target)];
        const remaining = target.filter((index) => index !== splinter[0]);
        let moved = true;
        while (moved && remaining.length > 1) {
          moved = false;
          for (let i = remaining.length - 1; i >= 0; i--) {
            const point = remaining[i];
            const avgSplinter = splinter.reduce((sum, other) => sum + euclidean(data[point], data[other]), 0) / splinter.length;
            const others = remaining.filter((other) => other !== point);
            const avgRemaining = others.length ? others.reduce((sum, other) => sum + euclidean(data[point], data[other]), 0) / others.length : Infinity;
            if (avgSplinter < avgRemaining) {
              splinter.push(point);
              remaining.splice(i, 1);
              moved = true;
            }
          }
        }
        left = splinter;
        right = remaining;
      } else {
        const subset = target.map((index) => data[index]);
        const model = new KMeans({ k: 2, seed: rng.fork(`divisive-${clusters.length}`).seed, nInit: 3 }).fit(subset);
        left = target.filter((_, index) => model.labels_[index] === 0);
        right = target.filter((_, index) => model.labels_[index] === 1);
      }
      if (left.length === 0 || right.length === 0) break;
      this.splits_.push({ parentSize: target.length, leftSize: left.length, rightSize: right.length, diameter: bestDiameter });
      clusters.splice(targetIndex, 1, left, right);
    }
    this.labels_ = new Array(data.length);
    clusters.forEach((indices, label) => indices.forEach((index) => {
      this.labels_[index] = label;
    }));
    this.clusterCenters_ = clusters.map((indices) => data[0].map((_, j) => indices.reduce((sum, index) => sum + data[index][j], 0) / indices.length));
    this.nClusters_ = clusters.length;
    return this;
  }
  mostDissimilar(data, indices) {
    let best = indices[0];
    let bestScore = -Infinity;
    for (const index of indices) {
      const average = indices.reduce((sum, other) => sum + euclidean(data[index], data[other]), 0) / indices.length;
      if (average > bestScore) {
        bestScore = average;
        best = index;
      }
    }
    return best;
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
}
export function wardInertiaIncrease(data, leftMembers, rightMembers) {
  const centroid = (members) => data[0].map((_, j) => members.reduce((sum, index) => sum + data[index][j], 0) / members.length);
  const leftCentroid = centroid(leftMembers);
  const rightCentroid = centroid(rightMembers);
  return (leftMembers.length * rightMembers.length) / (leftMembers.length + rightMembers.length) * squaredEuclidean(leftCentroid, rightCentroid);
}
export function linkageComparison(data, options = {}) {
  const k = options.k ?? 3;
  return LINKAGES.map((linkage) => {
    const model = new AgglomerativeClustering({ k, linkage }).fit(data);
    return { linkage, labels: model.labels_, merges: model.merges_.length, copheneticCorrelation: model.copheneticCorrelation(data) };
  });
}
