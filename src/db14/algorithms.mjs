import { ValidationError } from "./errors.mjs";
import { bfs, expandEdges, weaklyConnectedComponents } from "./traversal.mjs";
function adjacency(graph, options = {}) {
  const direction = options.direction ?? "out";
  const adj = new Map();
  for (const id of graph.allNodeIds()) {
    adj.set(id, []);
  }
  for (const edge of graph.allEdges()) {
    if (options.types && !options.types.includes(edge.type)) {
      continue;
    }
    const weight = options.weighted
      ? (typeof edge.props[options.weightKey ?? "weight"] === "number"
          ? edge.props[options.weightKey ?? "weight"]
          : 1)
      : 1;
    if (direction === "out" || direction === "both") {
      adj.get(edge.from).push({ to: edge.to, weight, edgeId: edge.id });
    }
    if (direction === "in" || direction === "both") {
      adj.get(edge.to).push({ to: edge.from, weight, edgeId: edge.id });
    }
  }
  return adj;
}
function undirectedAdjacency(graph, options = {}) {
  const adj = new Map();
  for (const id of graph.allNodeIds()) {
    adj.set(id, new Map());
  }
  for (const edge of graph.allEdges()) {
    if (options.types && !options.types.includes(edge.type)) {
      continue;
    }
    if (edge.from === edge.to && !options.selfLoops) {
      continue;
    }
    const weight = options.weighted
      ? (typeof edge.props[options.weightKey ?? "weight"] === "number"
          ? edge.props[options.weightKey ?? "weight"]
          : 1)
      : 1;
    const forward = adj.get(edge.from);
    forward.set(edge.to, (forward.get(edge.to) ?? 0) + weight);
    const backward = adj.get(edge.to);
    backward.set(edge.from, (backward.get(edge.from) ?? 0) + weight);
  }
  return adj;
}
export function degreeCentrality(graph, options = {}) {
  const n = graph.nodeCount();
  const result = new Map();
  for (const id of graph.allNodeIds()) {
    const out = graph.outDegree(id, options.types ?? null);
    const incoming = graph.inDegree(id, options.types ?? null);
    result.set(id, {
      out,
      in: incoming,
      total: out + incoming,
      normalized: n <= 1 ? 0 : (out + incoming) / (2 * (n - 1)),
      outNormalized: n <= 1 ? 0 : out / (n - 1),
      inNormalized: n <= 1 ? 0 : incoming / (n - 1),
    });
  }
  return result;
}
export function closenessCentrality(graph, options = {}) {
  const direction = options.direction ?? "out";
  const n = graph.nodeCount();
  const result = new Map();
  for (const id of graph.allNodeIds()) {
    const traversal = bfs(graph, id, { ...options, direction });
    let totalDistance = 0;
    let reached = 0;
    for (const entry of traversal.visited.values()) {
      if (entry.depth > 0) {
        totalDistance += entry.depth;
        reached += 1;
      }
    }
    let score = 0;
    if (reached > 0 && totalDistance > 0) {
      score = reached / totalDistance;
      if (options.wassermanFaust ?? true) {
        score *= n <= 1 ? 0 : reached / (n - 1);
      }
    }
    result.set(id, score);
  }
  return result;
}
export function harmonicCentrality(graph, options = {}) {
  const direction = options.direction ?? "out";
  const result = new Map();
  for (const id of graph.allNodeIds()) {
    const traversal = bfs(graph, id, { ...options, direction });
    let score = 0;
    for (const entry of traversal.visited.values()) {
      if (entry.depth > 0) {
        score += 1 / entry.depth;
      }
    }
    result.set(id, score);
  }
  return result;
}
export function betweennessCentrality(graph, options = {}) {
  const ids = graph.allNodeIds();
  const centrality = new Map(ids.map((id) => [id, 0]));
  const direction = options.direction ?? "out";
  for (const source of ids) {
    const stack = [];
    const predecessors = new Map(ids.map((id) => [id, []]));
    const sigma = new Map(ids.map((id) => [id, 0]));
    const distance = new Map(ids.map((id) => [id, -1]));
    sigma.set(source, 1);
    distance.set(source, 0);
    const queue = [source];
    let head = 0;
    while (head < queue.length) {
      const nodeId = queue[head];
      head += 1;
      stack.push(nodeId);
      for (const edge of expandEdges(graph, nodeId, { ...options, direction })) {
        const target = direction === "in" ? edge.from : direction === "both"
          ? (edge.from === nodeId ? edge.to : edge.from)
          : edge.to;
        if (distance.get(target) < 0) {
          distance.set(target, distance.get(nodeId) + 1);
          queue.push(target);
        }
        if (distance.get(target) === distance.get(nodeId) + 1) {
          sigma.set(target, sigma.get(target) + sigma.get(nodeId));
          predecessors.get(target).push(nodeId);
        }
      }
    }
    const delta = new Map(ids.map((id) => [id, 0]));
    while (stack.length > 0) {
      const nodeId = stack.pop();
      for (const predecessor of predecessors.get(nodeId)) {
        const share = (sigma.get(predecessor) / sigma.get(nodeId)) * (1 + delta.get(nodeId));
        delta.set(predecessor, delta.get(predecessor) + share);
      }
      if (nodeId !== source) {
        centrality.set(nodeId, centrality.get(nodeId) + delta.get(nodeId));
      }
    }
  }
  if (options.normalized) {
    const n = ids.length;
    const scale = n > 2 ? 1 / ((n - 1) * (n - 2)) : 0;
    for (const [id, value] of centrality) {
      centrality.set(id, value * scale);
    }
  }
  return centrality;
}
export function eigenvectorCentrality(graph, options = {}) {
  const iterations = options.iterations ?? 100;
  const tolerance = options.tolerance ?? 1e-9;
  const ids = graph.allNodeIds();
  if (ids.length === 0) {
    return new Map();
  }
  let scores = new Map(ids.map((id) => [id, 1 / ids.length]));
  const adj = adjacency(graph, { ...options, direction: "in" });
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = new Map(ids.map((id) => [id, 0]));
    for (const id of ids) {
      let sum = 0;
      for (const link of adj.get(id)) {
        sum += scores.get(link.to) * link.weight;
      }
      next.set(id, sum);
    }
    let norm = 0;
    for (const value of next.values()) {
      norm += value * value;
    }
    norm = Math.sqrt(norm);
    if (norm === 0) {
      return scores;
    }
    let delta = 0;
    for (const id of ids) {
      const normalized = next.get(id) / norm;
      delta = Math.max(delta, Math.abs(normalized - scores.get(id)));
      next.set(id, normalized);
    }
    scores = next;
    if (delta < tolerance) {
      break;
    }
  }
  return scores;
}
export function katzCentrality(graph, options = {}) {
  const alpha = options.alpha ?? 0.1;
  const beta = options.beta ?? 1;
  const iterations = options.iterations ?? 100;
  const ids = graph.allNodeIds();
  let scores = new Map(ids.map((id) => [id, beta]));
  const adj = adjacency(graph, { ...options, direction: "in" });
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = new Map();
    let delta = 0;
    for (const id of ids) {
      let sum = 0;
      for (const link of adj.get(id)) {
        sum += scores.get(link.to);
      }
      const value = alpha * sum + beta;
      next.set(id, value);
      delta = Math.max(delta, Math.abs(value - scores.get(id)));
    }
    scores = next;
    if (delta < 1e-10) {
      break;
    }
  }
  return scores;
}
export function pageRank(graph, options = {}) {
  const damping = options.damping ?? 0.85;
  const iterations = options.iterations ?? 100;
  const tolerance = options.tolerance ?? 1e-10;
  if (damping < 0 || damping >= 1) {
    throw new ValidationError("damping must be in [0, 1)");
  }
  const ids = graph.allNodeIds();
  const n = ids.length;
  if (n === 0) {
    return new Map();
  }
  const teleport = options.personalization ?? null;
  const base = new Map();
  if (teleport) {
    let total = 0;
    for (const id of ids) {
      total += teleport.get?.(id) ?? teleport[id] ?? 0;
    }
    for (const id of ids) {
      const raw = teleport.get?.(id) ?? teleport[id] ?? 0;
      base.set(id, total > 0 ? raw / total : 1 / n);
    }
  } else {
    for (const id of ids) {
      base.set(id, 1 / n);
    }
  }
  let ranks = new Map(base);
  const outLinks = new Map();
  for (const id of ids) {
    outLinks.set(id, graph.outEdges(id, options.types ?? null));
  }
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = new Map(ids.map((id) => [id, (1 - damping) * base.get(id)]));
    let danglingMass = 0;
    for (const id of ids) {
      if (outLinks.get(id).length === 0) {
        danglingMass += ranks.get(id);
      }
    }
    for (const id of ids) {
      next.set(id, next.get(id) + damping * danglingMass * base.get(id));
    }
    for (const id of ids) {
      const links = outLinks.get(id);
      if (links.length === 0) {
        continue;
      }
      const share = (damping * ranks.get(id)) / links.length;
      for (const edge of links) {
        next.set(edge.to, next.get(edge.to) + share);
      }
    }
    let delta = 0;
    for (const id of ids) {
      delta = Math.max(delta, Math.abs(next.get(id) - ranks.get(id)));
    }
    ranks = next;
    if (delta < tolerance) {
      break;
    }
  }
  return ranks;
}
export function personalizedPageRank(graph, seedIds, options = {}) {
  const personalization = new Map();
  for (const id of seedIds) {
    personalization.set(String(id), 1);
  }
  return pageRank(graph, { ...options, personalization });
}
export function hits(graph, options = {}) {
  const iterations = options.iterations ?? 100;
  const ids = graph.allNodeIds();
  let authority = new Map(ids.map((id) => [id, 1]));
  let hub = new Map(ids.map((id) => [id, 1]));
  const normalize = (scores) => {
    let norm = 0;
    for (const value of scores.values()) {
      norm += value * value;
    }
    norm = Math.sqrt(norm);
    if (norm === 0) {
      return scores;
    }
    const out = new Map();
    for (const [id, value] of scores) {
      out.set(id, value / norm);
    }
    return out;
  };
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const nextAuthority = new Map(ids.map((id) => [id, 0]));
    const nextHub = new Map(ids.map((id) => [id, 0]));
    for (const edge of graph.allEdges()) {
      if (options.types && !options.types.includes(edge.type)) {
        continue;
      }
      nextAuthority.set(edge.to, nextAuthority.get(edge.to) + hub.get(edge.from));
      nextHub.set(edge.from, nextHub.get(edge.from) + authority.get(edge.to));
    }
    authority = normalize(nextAuthority);
    hub = normalize(nextHub);
  }
  return { authority, hub };
}
export function labelPropagation(graph, options = {}) {
  const iterations = options.iterations ?? 50;
  const random = options.random ?? null;
  const adj = undirectedAdjacency(graph, options);
  const labels = new Map();
  for (const id of graph.allNodeIds()) {
    labels.set(id, id);
  }
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let changed = 0;
    let ids = graph.allNodeIds();
    if (random) {
      ids = [...ids].sort(() => random() - 0.5);
    }
    for (const id of ids) {
      const neighbors = adj.get(id);
      if (neighbors.size === 0) {
        continue;
      }
      const counts = new Map();
      for (const [neighbor, weight] of neighbors) {
        const label = labels.get(neighbor);
        counts.set(label, (counts.get(label) ?? 0) + weight);
      }
      let bestLabel = labels.get(id);
      let bestScore = -Infinity;
      for (const [label, score] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (score > bestScore) {
          bestScore = score;
          bestLabel = label;
        }
      }
      if (bestLabel !== labels.get(id)) {
        labels.set(id, bestLabel);
        changed += 1;
      }
    }
    if (changed === 0) {
      break;
    }
  }
  return groupCommunities(labels);
}
export function groupCommunities(assignment) {
  const groups = new Map();
  for (const [nodeId, community] of assignment) {
    if (!groups.has(community)) {
      groups.set(community, []);
    }
    groups.get(community).push(nodeId);
  }
  const communities = [...groups.entries()].map(([id, members]) => ({
    id,
    members: members.sort(),
    size: members.length,
  }));
  communities.sort((a, b) => b.size - a.size || String(a.id).localeCompare(String(b.id)));
  return { assignment: new Map(assignment), communities, count: communities.length };
}
export function modularity(graph, assignment, options = {}) {
  const adj = undirectedAdjacency(graph, options);
  let totalWeight = 0;
  const degree = new Map();
  for (const [id, neighbors] of adj) {
    let sum = 0;
    for (const weight of neighbors.values()) {
      sum += weight;
    }
    degree.set(id, sum);
    totalWeight += sum;
  }
  const m2 = totalWeight;
  if (m2 === 0) {
    return 0;
  }
  let quality = 0;
  for (const [id, neighbors] of adj) {
    for (const [neighbor, weight] of neighbors) {
      if (assignment.get(id) === assignment.get(neighbor)) {
        quality += weight - (degree.get(id) * degree.get(neighbor)) / m2;
      }
    }
  }
  return quality / m2;
}
export function louvain(graph, options = {}) {
  const resolution = options.resolution ?? 1;
  const maxPasses = options.maxPasses ?? 20;
  const adj = undirectedAdjacency(graph, options);
  const ids = graph.allNodeIds();
  const degree = new Map();
  let m2 = 0;
  for (const id of ids) {
    let sum = 0;
    for (const weight of adj.get(id).values()) {
      sum += weight;
    }
    degree.set(id, sum);
    m2 += sum;
  }
  const community = new Map(ids.map((id) => [id, id]));
  if (m2 === 0) {
    return { ...groupCommunities(community), modularity: 0 };
  }
  const communityDegree = new Map(ids.map((id) => [id, degree.get(id)]));
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let moved = 0;
    for (const id of ids) {
      const current = community.get(id);
      const neighborWeights = new Map();
      for (const [neighbor, weight] of adj.get(id)) {
        if (neighbor === id) {
          continue;
        }
        const target = community.get(neighbor);
        neighborWeights.set(target, (neighborWeights.get(target) ?? 0) + weight);
      }
      communityDegree.set(current, communityDegree.get(current) - degree.get(id));
      let bestCommunity = current;
      let bestGain = 0;
      const currentWeight = neighborWeights.get(current) ?? 0;
      const currentGain =
        currentWeight -
        (resolution * degree.get(id) * (communityDegree.get(current) ?? 0)) / m2;
      bestGain = currentGain;
      for (const [candidate, weight] of neighborWeights) {
        if (candidate === current) {
          continue;
        }
        const gain =
          weight -
          (resolution * degree.get(id) * (communityDegree.get(candidate) ?? 0)) / m2;
        if (gain > bestGain + 1e-12) {
          bestGain = gain;
          bestCommunity = candidate;
        }
      }
      community.set(id, bestCommunity);
      communityDegree.set(
        bestCommunity,
        (communityDegree.get(bestCommunity) ?? 0) + degree.get(id),
      );
      if (bestCommunity !== current) {
        moved += 1;
      }
    }
    if (moved === 0) {
      break;
    }
  }
  const grouped = groupCommunities(community);
  return { ...grouped, modularity: modularity(graph, community, options) };
}
export function triangles(graph, options = {}) {
  const adj = undirectedAdjacency(graph, options);
  const perNode = new Map();
  let total = 0;
  for (const id of graph.allNodeIds()) {
    const neighbors = [...adj.get(id).keys()].filter((neighbor) => neighbor !== id);
    let count = 0;
    for (let i = 0; i < neighbors.length; i += 1) {
      for (let j = i + 1; j < neighbors.length; j += 1) {
        if (adj.get(neighbors[i]).has(neighbors[j])) {
          count += 1;
        }
      }
    }
    perNode.set(id, count);
    total += count;
  }
  return { perNode, total: total / 3 };
}
export function clusteringCoefficient(graph, options = {}) {
  const adj = undirectedAdjacency(graph, options);
  const { perNode } = triangles(graph, options);
  const result = new Map();
  for (const id of graph.allNodeIds()) {
    const degree = [...adj.get(id).keys()].filter((neighbor) => neighbor !== id).length;
    if (degree < 2) {
      result.set(id, 0);
    } else {
      result.set(id, (2 * perNode.get(id)) / (degree * (degree - 1)));
    }
  }
  return result;
}
export function averageClustering(graph, options = {}) {
  const coefficients = clusteringCoefficient(graph, options);
  if (coefficients.size === 0) {
    return 0;
  }
  let sum = 0;
  for (const value of coefficients.values()) {
    sum += value;
  }
  return sum / coefficients.size;
}
export function kCore(graph, k, options = {}) {
  const adj = undirectedAdjacency(graph, options);
  const remaining = new Set(graph.allNodeIds());
  const degree = new Map();
  for (const id of remaining) {
    degree.set(id, [...adj.get(id).keys()].filter((neighbor) => neighbor !== id).length);
  }
  const queue = [...remaining].filter((id) => degree.get(id) < k);
  while (queue.length > 0) {
    const nodeId = queue.shift();
    if (!remaining.has(nodeId)) {
      continue;
    }
    remaining.delete(nodeId);
    for (const neighbor of adj.get(nodeId).keys()) {
      if (!remaining.has(neighbor) || neighbor === nodeId) {
        continue;
      }
      degree.set(neighbor, degree.get(neighbor) - 1);
      if (degree.get(neighbor) < k) {
        queue.push(neighbor);
      }
    }
  }
  return [...remaining].sort();
}
export function coreNumbers(graph, options = {}) {
  const result = new Map(graph.allNodeIds().map((id) => [id, 0]));
  let k = 1;
  for (;;) {
    const core = kCore(graph, k, options);
    if (core.length === 0) {
      break;
    }
    for (const id of core) {
      result.set(id, k);
    }
    k += 1;
    if (k > graph.nodeCount()) {
      break;
    }
  }
  return result;
}
export function connectedComponents(graph, options = {}) {
  return weaklyConnectedComponents(graph, options);
}
export function largestComponent(graph, options = {}) {
  const components = connectedComponents(graph, options);
  if (components.length === 0) {
    return [];
  }
  return components.reduce((best, component) =>
    component.length > best.length ? component : best,
  );
}
export function topScored(scores, limit = 10) {
  return [...scores.entries()]
    .map(([id, score]) => ({ id, score: typeof score === "object" ? score.total : score }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}
export function rankNodes(graph, metric, options = {}) {
  let scores;
  switch (metric) {
    case "pagerank":
      scores = pageRank(graph, options);
      break;
    case "degree":
      scores = degreeCentrality(graph, options);
      break;
    case "closeness":
      scores = closenessCentrality(graph, options);
      break;
    case "betweenness":
      scores = betweennessCentrality(graph, options);
      break;
    case "eigenvector":
      scores = eigenvectorCentrality(graph, options);
      break;
    case "harmonic":
      scores = harmonicCentrality(graph, options);
      break;
    case "katz":
      scores = katzCentrality(graph, options);
      break;
    default:
      throw new ValidationError(`unknown metric: ${metric}`);
  }
  return topScored(scores, options.limit ?? 10);
}
export function graphSummary(graph) {
  const stats = graph.stats();
  const components = connectedComponents(graph);
  const ranks = pageRank(graph);
  return {
    ...stats,
    componentCount: components.length,
    largestComponentSize: components.length
      ? Math.max(...components.map((component) => component.length))
      : 0,
    averageClustering: averageClustering(graph),
    triangles: triangles(graph).total,
    topPageRank: topScored(ranks, 5),
  };
}
export function similarityRecommendations(graph, nodeId, options = {}) {
  const limit = options.limit ?? 10;
  const mine = new Set(graph.neighborIds(nodeId, "both"));
  const scores = new Map();
  for (const neighbor of mine) {
    for (const candidate of graph.neighborIds(neighbor, "both")) {
      if (candidate === String(nodeId) || mine.has(candidate)) {
        continue;
      }
      scores.set(candidate, (scores.get(candidate) ?? 0) + 1);
    }
  }
  return [...scores.entries()]
    .map(([id, score]) => ({ id, score, node: graph.findNode(id) }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}
