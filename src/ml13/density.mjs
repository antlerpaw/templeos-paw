import { createRNG } from "./rng.mjs";
import { distanceFunction, euclidean, pairwiseDistances, quantile, validateDataset } from "./linalg.mjs";
export function neighborhoodIndices(distances, index, eps) {
  const result = [];
  for (let j = 0; j < distances.length; j++) if (distances[index][j] <= eps) result.push(j);
  return result;
}
export class DBSCAN {
  constructor(options = {}) {
    this.eps = options.eps ?? 0.5;
    this.minSamples = options.minSamples ?? 5;
    this.metric = options.metric ?? "euclidean";
    if (!(this.eps > 0)) throw new RangeError("eps must be positive");
    if (!Number.isInteger(this.minSamples) || this.minSamples < 1) throw new RangeError("minSamples must be positive integer");
  }
  fit(data) {
    validateDataset(data);
    const distances = pairwiseDistances(data, null, this.metric);
    const neighborhoods = data.map((_, index) => neighborhoodIndices(distances, index, this.eps));
    this.coreSampleIndices_ = neighborhoods.map((neighbors, index) => (neighbors.length >= this.minSamples ? index : -1)).filter((index) => index >= 0);
    const coreSet = new Set(this.coreSampleIndices_);
    const labels = new Array(data.length).fill(-1);
    let cluster = 0;
    for (const coreIndex of this.coreSampleIndices_) {
      if (labels[coreIndex] !== -1) continue;
      const queue = [coreIndex];
      labels[coreIndex] = cluster;
      let head = 0;
      while (head < queue.length) {
        const current = queue[head++];
        if (!coreSet.has(current)) continue;
        for (const neighbor of neighborhoods[current]) {
          if (labels[neighbor] === -1) {
            labels[neighbor] = cluster;
            queue.push(neighbor);
          }
        }
      }
      cluster++;
    }
    this.labels_ = labels;
    this.nClusters_ = cluster;
    this.components_ = this.coreSampleIndices_.map((index) => [...data[index]]);
    this.coreLabels_ = this.coreSampleIndices_.map((index) => labels[index]);
    this.borderSampleIndices_ = labels.map((label, index) => (label >= 0 && !coreSet.has(index) ? index : -1)).filter((index) => index >= 0);
    this.noiseIndices_ = labels.map((label, index) => (label === -1 ? index : -1)).filter((index) => index >= 0);
    this.trainingData_ = data.map((row) => [...row]);
    return this;
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
  predict(data) {
    if (!this.components_) throw new Error("DBSCAN is not fitted");
    const distance = distanceFunction(this.metric);
    return data.map((row) => {
      let bestLabel = -1;
      let bestDistance = Infinity;
      this.components_.forEach((core, index) => {
        const value = distance(row, core);
        if (value < bestDistance) {
          bestDistance = value;
          bestLabel = this.coreLabels_[index];
        }
      });
      return bestDistance <= this.eps ? bestLabel : -1;
    });
  }
  checkpoint() {
    return { type: "DBSCAN", version: 1, params: { eps: this.eps, minSamples: this.minSamples, metric: typeof this.metric === "string" ? this.metric : "euclidean" }, labels: this.labels_, coreSampleIndices: this.coreSampleIndices_, components: this.components_, coreLabels: this.coreLabels_, nClusters: this.nClusters_ };
  }
  toJSON() {
    return this.checkpoint();
  }
  static fromCheckpoint(checkpoint) {
    const model = new DBSCAN(checkpoint.params);
    model.labels_ = checkpoint.labels;
    model.coreSampleIndices_ = checkpoint.coreSampleIndices;
    model.components_ = checkpoint.components;
    model.coreLabels_ = checkpoint.coreLabels;
    model.nClusters_ = checkpoint.nClusters;
    return model;
  }
}
export function kDistanceGraph(data, k = 4, metric = "euclidean") {
  validateDataset(data);
  const distances = pairwiseDistances(data, null, metric);
  const values = distances.map((row, index) => {
    const sorted = row.filter((_, j) => j !== index).sort((a, b) => a - b);
    return sorted[Math.min(k - 1, sorted.length - 1)];
  });
  return values.sort((a, b) => a - b);
}
export function estimateEps(data, k = 4, quantileValue = 0.9) {
  const graph = kDistanceGraph(data, k);
  return quantile(graph, quantileValue);
}
export function coreDistances(data, minSamples, metric = "euclidean") {
  const distances = pairwiseDistances(data, null, metric);
  return distances.map((row) => {
    const sorted = [...row].sort((a, b) => a - b);
    return sorted[Math.min(minSamples - 1, sorted.length - 1)];
  });
}
export function mutualReachabilityMatrix(data, minSamples, metric = "euclidean") {
  const distances = pairwiseDistances(data, null, metric);
  const core = distances.map((row) => [...row].sort((a, b) => a - b)[Math.min(minSamples - 1, row.length - 1)]);
  const matrix = distances.map((row, i) => row.map((value, j) => Math.max(core[i], core[j], value)));
  return { matrix, coreDistances: core, distances };
}
export function minimumSpanningTree(distanceMatrix) {
  const n = distanceMatrix.length;
  const inTree = new Array(n).fill(false);
  const bestDistance = new Array(n).fill(Infinity);
  const bestParent = new Array(n).fill(-1);
  bestDistance[0] = 0;
  const edges = [];
  for (let iteration = 0; iteration < n; iteration++) {
    let node = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!inTree[i] && bestDistance[i] < best) {
        best = bestDistance[i];
        node = i;
      }
    }
    if (node === -1) break;
    inTree[node] = true;
    if (bestParent[node] >= 0) edges.push({ from: bestParent[node], to: node, weight: bestDistance[node] });
    for (let neighbor = 0; neighbor < n; neighbor++) {
      if (!inTree[neighbor] && distanceMatrix[node][neighbor] < bestDistance[neighbor]) {
        bestDistance[neighbor] = distanceMatrix[node][neighbor];
        bestParent[neighbor] = node;
      }
    }
  }
  return edges.sort((a, b) => a.weight - b.weight);
}
export function singleLinkageMerges(n, edges) {
  const parent = Array.from({ length: n }, (_, index) => index);
  const members = new Map(Array.from({ length: n }, (_, index) => [index, [index]]));
  const find = (value) => {
    let root = value;
    while (parent[root] !== root) root = parent[root];
    while (parent[value] !== value) {
      const next = parent[value];
      parent[value] = root;
      value = next;
    }
    return root;
  };
  const merges = [];
  let nextId = n;
  const clusterMembers = new Map(Array.from({ length: n }, (_, index) => [index, [index]]));
  const rootToId = new Map(Array.from({ length: n }, (_, index) => [index, index]));
  for (const edge of edges) {
    const rootA = find(edge.from);
    const rootB = find(edge.to);
    if (rootA === rootB) continue;
    const idA = rootToId.get(rootA);
    const idB = rootToId.get(rootB);
    const merged = [...clusterMembers.get(idA), ...clusterMembers.get(idB)];
    merges.push({ id: nextId, left: idA, right: idB, distance: edge.weight, size: merged.length, members: merged });
    clusterMembers.set(nextId, merged);
    parent[rootB] = rootA;
    rootToId.set(rootA, nextId);
    nextId++;
    if (merged.length === n) break;
  }
  return merges;
}
export class HDBSCANLite {
  constructor(options = {}) {
    this.minClusterSize = options.minClusterSize ?? 10;
    this.minSamples = options.minSamples ?? this.minClusterSize;
    this.metric = options.metric ?? "euclidean";
    this.clusterSelectionEpsilon = options.clusterSelectionEpsilon ?? 0;
    this.allowSingleCluster = options.allowSingleCluster ?? false;
    if (this.minClusterSize < 2) throw new RangeError("minClusterSize must be at least 2");
  }
  fit(data) {
    validateDataset(data);
    const { matrix, coreDistances: core } = mutualReachabilityMatrix(data, this.minSamples, this.metric);
    this.coreDistances_ = core;
    this.mstEdges_ = minimumSpanningTree(matrix);
    this.merges_ = singleLinkageMerges(data.length, this.mstEdges_);
    const tree = this.buildCondensedTree(data.length);
    this.condensedTree_ = tree.nodes;
    const selected = this.selectClusters(tree, data.length);
    this.selectedClusters_ = selected;
    const labels = new Array(data.length).fill(-1);
    const strengths = new Array(data.length).fill(0);
    selected.forEach((cluster, label) => {
      for (const point of cluster.members) {
        if (labels[point] === -1) {
          labels[point] = label;
          strengths[point] = cluster.strengths.get(point) ?? 0.5;
        }
      }
    });
    this.labels_ = labels;
    this.probabilities_ = strengths;
    this.outlierScores_ = this.computeOutlierScores(labels, strengths);
    this.nClusters_ = selected.length;
    this.clusterPersistence_ = selected.map((cluster) => cluster.stability);
    return this;
  }
  buildCondensedTree(n) {
    const nodes = new Map();
    const rootMerge = this.merges_[this.merges_.length - 1];
    let nextNodeId = 0;
    const process = (merge, parentId, birthLambda) => {
      const nodeId = nextNodeId++;
      const lambda = merge.distance === 0 ? Infinity : 1 / merge.distance;
      const node = {
        id: nodeId,
        parent: parentId,
        birthLambda,
        deathLambda: lambda,
        members: merge.members,
        size: merge.members.length,
        children: [],
        pointsDying: [],
        stability: 0,
      };
      nodes.set(nodeId, node);
      const leftMerge = this.merges_.find((candidate) => candidate.id === merge.left);
      const rightMerge = this.merges_.find((candidate) => candidate.id === merge.right);
      const leftMembers = leftMerge ? leftMerge.members : [merge.left];
      const rightMembers = rightMerge ? rightMerge.members : [merge.right];
      const leftBig = leftMembers.length >= this.minClusterSize;
      const rightBig = rightMembers.length >= this.minClusterSize;
      if (leftBig && rightBig && leftMerge && rightMerge) {
        node.children.push(process(leftMerge, nodeId, lambda));
        node.children.push(process(rightMerge, nodeId, lambda));
      } else if (leftBig && leftMerge) {
        node.pointsDying.push(...rightMembers.map((point) => ({ point, lambda })));
        const childId = process(leftMerge, nodeId, birthLambda);
        const child = nodes.get(childId);
        node.children = child.children;
        node.pointsDying.push(...child.pointsDying);
        node.deathLambda = child.deathLambda;
        nodes.delete(childId);
        node.children.forEach((childNodeId) => {
          nodes.get(childNodeId).parent = nodeId;
        });
      } else if (rightBig && rightMerge) {
        node.pointsDying.push(...leftMembers.map((point) => ({ point, lambda })));
        const childId = process(rightMerge, nodeId, birthLambda);
        const child = nodes.get(childId);
        node.children = child.children;
        node.pointsDying.push(...child.pointsDying);
        node.deathLambda = child.deathLambda;
        nodes.delete(childId);
        node.children.forEach((childNodeId) => {
          nodes.get(childNodeId).parent = nodeId;
        });
      } else {
        node.pointsDying.push(...merge.members.map((point) => ({ point, lambda })));
      }
      return nodeId;
    };
    let rootId;
    if (rootMerge) rootId = process(rootMerge, -1, 0);
    else {
      nodes.set(0, { id: 0, parent: -1, birthLambda: 0, deathLambda: 0, members: [0], size: 1, children: [], pointsDying: [{ point: 0, lambda: 0 }], stability: 0 });
      rootId = 0;
    }
    for (const node of nodes.values()) {
      let stability = 0;
      const deathByPoint = new Map(node.pointsDying.map((entry) => [entry.point, entry.lambda]));
      for (const point of node.members) {
        const death = Math.min(deathByPoint.get(point) ?? node.deathLambda, node.deathLambda);
        stability += Math.max(0, Math.min(death, 1e12) - node.birthLambda);
      }
      node.stability = stability;
    }
    return { nodes, rootId, n };
  }
  selectClusters(tree, n) {
    const { nodes, rootId } = tree;
    const selected = [];
    const visit = (nodeId) => {
      const node = nodes.get(nodeId);
      if (!node) return { stability: 0, selected: [] };
      if (node.children.length === 0) {
        if (node.size >= this.minClusterSize && (this.allowSingleCluster || nodeId !== rootId || n >= this.minClusterSize)) {
          return { stability: node.stability, selected: [node] };
        }
        return { stability: 0, selected: [] };
      }
      const childResults = node.children.map(visit);
      const childStability = childResults.reduce((sum, result) => sum + result.stability, 0);
      const epsilonLambda = this.clusterSelectionEpsilon > 0 ? 1 / this.clusterSelectionEpsilon : Infinity;
      const forced = node.deathLambda >= epsilonLambda && nodeId !== rootId;
      if (!forced && childStability > node.stability) {
        return { stability: childStability, selected: childResults.flatMap((result) => result.selected) };
      }
      if (nodeId === rootId && !this.allowSingleCluster && childResults.some((result) => result.selected.length > 0)) {
        return { stability: childStability, selected: childResults.flatMap((result) => result.selected) };
      }
      return { stability: node.stability, selected: [node] };
    };
    const result = visit(rootId);
    for (const node of result.selected) {
      const deathByPoint = new Map(node.pointsDying.map((entry) => [entry.point, entry.lambda]));
      const strengths = new Map();
      const maxLambda = Math.max(...node.members.map((point) => deathByPoint.get(point) ?? node.deathLambda), node.deathLambda, 1e-12);
      for (const point of node.members) {
        const death = deathByPoint.get(point) ?? node.deathLambda;
        strengths.set(point, Math.max(0, Math.min(1, death / maxLambda)));
      }
      const members = node.members.filter((point) => {
        const death = deathByPoint.get(point);
        return death === undefined || death > node.birthLambda;
      });
      if (members.length >= Math.min(this.minClusterSize, n)) {
        selected.push({ nodeId: node.id, members, strengths, stability: node.stability, birthLambda: node.birthLambda, deathLambda: node.deathLambda });
      }
    }
    selected.sort((a, b) => Math.min(...a.members) - Math.min(...b.members));
    return selected;
  }
  computeOutlierScores(labels, strengths) {
    const maxCore = Math.max(...this.coreDistances_, 1e-12);
    return labels.map((label, index) => {
      if (label >= 0) return 1 - strengths[index];
      return Math.min(1, 0.5 + this.coreDistances_[index] / (2 * maxCore));
    });
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
  checkpoint() {
    return { type: "HDBSCANLite", version: 1, params: { minClusterSize: this.minClusterSize, minSamples: this.minSamples, metric: typeof this.metric === "string" ? this.metric : "euclidean" }, labels: this.labels_, probabilities: this.probabilities_, outlierScores: this.outlierScores_, clusterPersistence: this.clusterPersistence_, mstEdges: this.mstEdges_ };
  }
  toJSON() {
    return this.checkpoint();
  }
}
export class OPTICS {
  constructor(options = {}) {
    this.minSamples = options.minSamples ?? 5;
    this.maxEps = options.maxEps ?? Infinity;
    this.metric = options.metric ?? "euclidean";
    this.xi = options.xi ?? 0.05;
  }
  fit(data) {
    validateDataset(data);
    const distances = pairwiseDistances(data, null, this.metric);
    const n = data.length;
    const coreDistances = distances.map((row) => {
      const sorted = [...row].sort((a, b) => a - b);
      const value = sorted[Math.min(this.minSamples - 1, n - 1)];
      return value <= this.maxEps ? value : Infinity;
    });
    const processed = new Array(n).fill(false);
    const reachability = new Array(n).fill(Infinity);
    const ordering = [];
    const predecessor = new Array(n).fill(-1);
    for (let start = 0; start < n; start++) {
      if (processed[start]) continue;
      const seeds = [{ index: start, reachability: Infinity }];
      while (seeds.length > 0) {
        seeds.sort((a, b) => a.reachability - b.reachability);
        const current = seeds.shift();
        if (processed[current.index]) continue;
        processed[current.index] = true;
        ordering.push(current.index);
        if (!Number.isFinite(coreDistances[current.index])) continue;
        for (let neighbor = 0; neighbor < n; neighbor++) {
          if (processed[neighbor] || neighbor === current.index) continue;
          const distance = distances[current.index][neighbor];
          if (distance > this.maxEps) continue;
          const newReachability = Math.max(coreDistances[current.index], distance);
          if (newReachability < reachability[neighbor]) {
            reachability[neighbor] = newReachability;
            predecessor[neighbor] = current.index;
            const existing = seeds.find((seed) => seed.index === neighbor);
            if (existing) existing.reachability = newReachability;
            else seeds.push({ index: neighbor, reachability: newReachability });
          }
        }
      }
    }
    this.ordering_ = ordering;
    this.reachability_ = ordering.map((index) => reachability[index]);
    this.coreDistances_ = ordering.map((index) => coreDistances[index]);
    this.predecessor_ = predecessor;
    this.labels_ = this.extractDBSCAN(this.maxEps === Infinity ? this.suggestEps() : this.maxEps);
    return this;
  }
  suggestEps() {
    const finite = this.reachability_.filter(Number.isFinite).sort((a, b) => a - b);
    return finite.length ? quantile(finite, 0.85) : 0.5;
  }
  extractDBSCAN(eps) {
    const labels = new Array(this.ordering_.length).fill(-1);
    let cluster = -1;
    this.ordering_.forEach((point, position) => {
      if (this.reachability_[position] > eps) {
        if (this.coreDistances_[position] <= eps) {
          cluster++;
          labels[point] = cluster;
        } else labels[point] = -1;
      } else labels[point] = cluster;
    });
    return labels;
  }
  extractXi(xi = this.xi) {
    const labels = new Array(this.ordering_.length).fill(-1);
    const reachability = this.reachability_.map((value) => (Number.isFinite(value) ? value : Math.max(...this.reachability_.filter(Number.isFinite), 1)));
    let cluster = -1;
    let inCluster = false;
    for (let position = 0; position < reachability.length; position++) {
      const previous = position === 0 ? reachability[position] : reachability[position - 1];
      const next = position + 1 < reachability.length ? reachability[position + 1] : reachability[position];
      const steepDown = previous > 0 && reachability[position] <= previous * (1 - xi);
      const steepUp = reachability[position] > 0 && next >= reachability[position] * (1 + xi);
      if (steepDown && !inCluster) {
        cluster++;
        inCluster = true;
      }
      if (inCluster) labels[this.ordering_[position]] = cluster;
      if (steepUp && inCluster && position > 0) inCluster = false;
    }
    const sizes = new Map();
    labels.forEach((label) => {
      if (label >= 0) sizes.set(label, (sizes.get(label) ?? 0) + 1);
    });
    return labels.map((label) => (label >= 0 && sizes.get(label) >= this.minSamples ? label : -1));
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
  checkpoint() {
    return { type: "OPTICS", version: 1, params: { minSamples: this.minSamples, maxEps: this.maxEps === Infinity ? null : this.maxEps, xi: this.xi }, ordering: this.ordering_, reachability: this.reachability_.map((value) => (Number.isFinite(value) ? value : null)), coreDistances: this.coreDistances_.map((value) => (Number.isFinite(value) ? value : null)), labels: this.labels_ };
  }
  toJSON() {
    return this.checkpoint();
  }
}
export function estimateBandwidth(data, quantileValue = 0.3, nSamples = null, seed = 42) {
  validateDataset(data);
  const rng = createRNG(seed);
  const sample = nSamples && nSamples < data.length ? rng.sample(data, nSamples) : data;
  const distances = pairwiseDistances(sample);
  const flat = [];
  for (let i = 0; i < sample.length; i++) for (let j = i + 1; j < sample.length; j++) flat.push(distances[i][j]);
  return Math.max(quantile(flat, quantileValue), 1e-9);
}
export class MeanShift {
  constructor(options = {}) {
    this.bandwidth = options.bandwidth ?? null;
    this.kernel = options.kernel ?? "gaussian";
    this.maxIter = options.maxIter ?? 300;
    this.tol = options.tol ?? 1e-6;
    this.seed = options.seed ?? 42;
    this.binSeeding = options.binSeeding ?? false;
    this.minBinFrequency = options.minBinFrequency ?? 1;
    this.clusterAll = options.clusterAll ?? true;
  }
  fit(data) {
    validateDataset(data);
    this.bandwidth_ = this.bandwidth ?? estimateBandwidth(data, 0.3, Math.min(data.length, 300), this.seed);
    const seeds = this.binSeeding ? this.binSeeds(data) : data.map((row) => [...row]);
    const modes = [];
    const seedModes = [];
    for (const seedPoint of seeds) {
      const mode = this.shiftPoint(data, seedPoint);
      seedModes.push(mode);
      if (!modes.some((existing) => euclidean(existing.center, mode) <= this.bandwidth_ * 0.5)) {
        modes.push({ center: mode, count: 1 });
      } else {
        const nearest = modes.reduce((best, candidate) => (euclidean(candidate.center, mode) < euclidean(best.center, mode) ? candidate : best), modes[0]);
        nearest.count++;
      }
    }
    modes.sort((a, b) => b.count - a.count);
    this.clusterCenters_ = modes.map((mode) => mode.center);
    this.labels_ = data.map((row) => {
      let best = 0;
      let bestDistance = Infinity;
      this.clusterCenters_.forEach((center, index) => {
        const distance = euclidean(row, center);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      return this.clusterAll || bestDistance <= this.bandwidth_ ? best : -1;
    });
    this.nClusters_ = this.clusterCenters_.length;
    this.seedModes_ = seedModes;
    return this;
  }
  binSeeds(data) {
    const bins = new Map();
    for (const row of data) {
      const key = row.map((value) => Math.round(value / this.bandwidth_)).join(",");
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push(row);
    }
    return [...bins.values()]
      .filter((rows) => rows.length >= this.minBinFrequency)
      .map((rows) => rows[0].map((_, j) => rows.reduce((sum, row) => sum + row[j], 0) / rows.length));
  }
  shiftPoint(data, start) {
    let current = [...start];
    for (let iteration = 0; iteration < this.maxIter; iteration++) {
      const numerator = new Array(current.length).fill(0);
      let denominator = 0;
      for (const row of data) {
        const distance = euclidean(row, current);
        let weight;
        if (this.kernel === "flat") weight = distance <= this.bandwidth_ ? 1 : 0;
        else if (this.kernel === "epanechnikov") weight = distance <= this.bandwidth_ ? 1 - (distance / this.bandwidth_) ** 2 : 0;
        else weight = Math.exp(-0.5 * (distance / this.bandwidth_) ** 2);
        if (weight === 0) continue;
        denominator += weight;
        row.forEach((value, j) => {
          numerator[j] += weight * value;
        });
      }
      if (denominator === 0) break;
      const next = numerator.map((value) => value / denominator);
      if (euclidean(next, current) < this.tol) return next;
      current = next;
    }
    return current;
  }
  predict(data) {
    if (!this.clusterCenters_) throw new Error("MeanShift is not fitted");
    return data.map((row) => {
      let best = 0;
      let bestDistance = Infinity;
      this.clusterCenters_.forEach((center, index) => {
        const distance = euclidean(row, center);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      return this.clusterAll || bestDistance <= this.bandwidth_ ? best : -1;
    });
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
  checkpoint() {
    return { type: "MeanShift", version: 1, params: { bandwidth: this.bandwidth_, kernel: this.kernel, seed: this.seed }, clusterCenters: this.clusterCenters_, labels: this.labels_ };
  }
  toJSON() {
    return this.checkpoint();
  }
  static fromCheckpoint(checkpoint) {
    const model = new MeanShift(checkpoint.params);
    model.bandwidth_ = checkpoint.params.bandwidth;
    model.clusterCenters_ = checkpoint.clusterCenters;
    model.labels_ = checkpoint.labels;
    return model;
  }
}
