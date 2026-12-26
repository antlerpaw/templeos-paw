import { compareValues } from "./util.mjs";
function adjacency(store, options = {}) {
  const direction = options.direction || "out";
  const types = options.types || null;
  const adj = new Map();
  const reverse = new Map();
  for (const id of store.nodes.keys()) {
    adj.set(id, []);
    reverse.set(id, []);
  }
  for (const edge of store.edges.values()) {
    if (types && !types.includes(edge.type)) {
      continue;
    }
    const weight = weightOf(edge, options);
    const add = (from, to) => {
      adj.get(from).push({ to, edge: edge.id, weight });
      reverse.get(to).push({ to: from, edge: edge.id, weight });
    };
    if (direction === "out") {
      add(edge.from, edge.to);
    } else if (direction === "in") {
      add(edge.to, edge.from);
    } else {
      add(edge.from, edge.to);
      if (edge.from !== edge.to) {
        add(edge.to, edge.from);
      }
    }
  }
  return { adj, reverse };
}
function weightOf(edge, options) {
  if (!options.weightProp) {
    return 1;
  }
  const value = edge.props[options.weightProp];
  return typeof value === "number" && Number.isFinite(value) ? value : 1;
}
function sortedScores(scores) {
  return [...scores.entries()]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score || compareValues(a.id, b.id));
}
export function degreeCentrality(store, options = {}) {
  const scores = new Map();
  const n = store.nodeCount;
  for (const id of store.nodes.keys()) {
    const degree = store.degree(id, { direction: options.direction || "both" });
    scores.set(id, n > 1 ? degree / (2 * (n - 1)) : 0);
  }
  return sortedScores(scores);
}
export function pageRank(store, options = {}) {
  const damping = options.damping ?? 0.85;
  const iterations = options.iterations ?? 100;
  const tolerance = options.tolerance ?? 1e-9;
  const ids = [...store.nodes.keys()];
  const n = ids.length;
  if (n === 0) {
    return [];
  }
  const { adj } = adjacency(store, { ...options, direction: options.direction || "out" });
  let ranks = new Map(ids.map((id) => [id, 1 / n]));
  const personalization = options.personalization || null;
  const teleport = new Map();
  if (personalization) {
    let total = 0;
    for (const id of ids) {
      total += personalization[id] || 0;
    }
    for (const id of ids) {
      teleport.set(id, total > 0 ? (personalization[id] || 0) / total : 1 / n);
    }
  } else {
    for (const id of ids) {
      teleport.set(id, 1 / n);
    }
  }
  for (let iteration = 0; iteration < iterations; iteration++) {
    const next = new Map(ids.map((id) => [id, (1 - damping) * teleport.get(id)]));
    let danglingMass = 0;
    for (const id of ids) {
      const out = adj.get(id);
      if (out.length === 0) {
        danglingMass += ranks.get(id);
      }
    }
    for (const id of ids) {
      next.set(id, next.get(id) + damping * danglingMass * teleport.get(id));
    }
    for (const id of ids) {
      const out = adj.get(id);
      if (out.length === 0) {
        continue;
      }
      let totalWeight = 0;
      for (const link of out) {
        totalWeight += link.weight;
      }
      for (const link of out) {
        const share = totalWeight > 0 ? link.weight / totalWeight : 1 / out.length;
        next.set(link.to, next.get(link.to) + damping * ranks.get(id) * share);
      }
    }
    let delta = 0;
    for (const id of ids) {
      delta += Math.abs(next.get(id) - ranks.get(id));
    }
    ranks = next;
    if (delta < tolerance) {
      break;
    }
  }
  return sortedScores(ranks);
}
export function labelPropagation(store, options = {}) {
  const iterations = options.iterations ?? 50;
  const { adj } = adjacency(store, { ...options, direction: "both" });
  const labels = new Map();
  let seed = 0;
  for (const id of store.nodes.keys()) {
    const node = store.nodes.get(id);
    if (options.seedProp && node.props[options.seedProp] !== undefined) {
      labels.set(id, String(node.props[options.seedProp]));
    } else {
      labels.set(id, `c${seed++}`);
    }
  }
  const ids = [...store.nodes.keys()];
  for (let iteration = 0; iteration < iterations; iteration++) {
    let changed = 0;
    const order = options.shuffle ? shuffle(ids, iteration + 7) : ids;
    for (const id of order) {
      const neighbors = adj.get(id);
      if (neighbors.length === 0) {
        continue;
      }
      const counts = new Map();
      for (const link of neighbors) {
        const label = labels.get(link.to);
        counts.set(label, (counts.get(label) || 0) + link.weight);
      }
      let best = labels.get(id);
      let bestCount = counts.get(best) || 0;
      for (const [label, count] of [...counts.entries()].sort((a, b) => compareValues(a[0], b[0]))) {
        if (count > bestCount) {
          best = label;
          bestCount = count;
        }
      }
      if (best !== labels.get(id)) {
        labels.set(id, best);
        changed++;
      }
    }
    if (changed === 0) {
      break;
    }
  }
  return communitiesFromLabels(labels);
}
function shuffle(items, seed) {
  const out = [...items];
  let state = seed * 2654435761 >>> 0;
  for (let i = out.length - 1; i > 0; i--) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}
export function communitiesFromLabels(labels) {
  const groups = new Map();
  for (const [id, label] of labels) {
    if (!groups.has(label)) {
      groups.set(label, []);
    }
    groups.get(label).push(id);
  }
  const communities = [...groups.entries()]
    .map(([label, members]) => ({ label, members: members.sort() }))
    .sort((a, b) => b.members.length - a.members.length || compareValues(a.label, b.label));
  communities.forEach((community, index) => {
    community.id = index;
  });
  return { labels: new Map(labels), communities, count: communities.length };
}
export function modularity(store, labels, options = {}) {
  const { adj } = adjacency(store, { ...options, direction: "both" });
  let m2 = 0;
  const degree = new Map();
  for (const [id, links] of adj) {
    let total = 0;
    for (const link of links) {
      total += link.weight;
    }
    degree.set(id, total);
    m2 += total;
  }
  if (m2 === 0) {
    return 0;
  }
  const weights = new Map();
  for (const [id, links] of adj) {
    for (const link of links) {
      const key = `${id}\u0000${link.to}`;
      weights.set(key, (weights.get(key) || 0) + link.weight);
    }
  }
  let q = 0;
  for (const id of adj.keys()) {
    for (const other of adj.keys()) {
      if (labels.get(id) !== labels.get(other)) {
        continue;
      }
      const actual = weights.get(`${id}\u0000${other}`) || 0;
      q += actual - (degree.get(id) * degree.get(other)) / m2;
    }
  }
  return q / m2;
}
export function louvainLite(store, options = {}) {
  const resolution = options.resolution ?? 1;
  const maxPasses = options.maxPasses ?? 20;
  const { adj } = adjacency(store, { ...options, direction: "both" });
  const ids = [...store.nodes.keys()];
  const community = new Map(ids.map((id, index) => [id, index]));
  const degree = new Map();
  let m2 = 0;
  for (const id of ids) {
    let total = 0;
    for (const link of adj.get(id)) {
      total += link.weight;
    }
    degree.set(id, total);
    m2 += total;
  }
  if (m2 === 0) {
    const labels = new Map(ids.map((id) => [id, `c${community.get(id)}`]));
    return { ...communitiesFromLabels(labels), modularity: 0, passes: 0 };
  }
  const communityDegree = new Map();
  for (const id of ids) {
    communityDegree.set(community.get(id), degree.get(id));
  }
  let passes = 0;
  for (let pass = 0; pass < maxPasses; pass++) {
    passes++;
    let moved = 0;
    for (const id of ids) {
      const current = community.get(id);
      const weightsTo = new Map();
      for (const link of adj.get(id)) {
        if (link.to === id) {
          continue;
        }
        const target = community.get(link.to);
        weightsTo.set(target, (weightsTo.get(target) || 0) + link.weight);
      }
      communityDegree.set(current, communityDegree.get(current) - degree.get(id));
      let bestCommunity = current;
      let bestGain = (weightsTo.get(current) || 0) - (resolution * degree.get(id) * (communityDegree.get(current) || 0)) / m2;
      for (const [candidate, weightIn] of [...weightsTo.entries()].sort((a, b) => a[0] - b[0])) {
        if (candidate === current) {
          continue;
        }
        const gain = weightIn - (resolution * degree.get(id) * (communityDegree.get(candidate) || 0)) / m2;
        if (gain > bestGain + 1e-12) {
          bestGain = gain;
          bestCommunity = candidate;
        }
      }
      community.set(id, bestCommunity);
      communityDegree.set(bestCommunity, (communityDegree.get(bestCommunity) || 0) + degree.get(id));
      if (bestCommunity !== current) {
        moved++;
      }
    }
    if (moved === 0) {
      break;
    }
  }
  const labels = new Map(ids.map((id) => [id, `c${community.get(id)}`]));
  const result = communitiesFromLabels(labels);
  return { ...result, modularity: modularity(store, labels, options), passes };
}
export function betweennessCentrality(store, options = {}) {
  const { adj } = adjacency(store, { ...options, direction: options.direction || "out" });
  const ids = [...store.nodes.keys()];
  const scores = new Map(ids.map((id) => [id, 0]));
  for (const source of ids) {
    const stack = [];
    const predecessors = new Map(ids.map((id) => [id, []]));
    const sigma = new Map(ids.map((id) => [id, 0]));
    const dist = new Map(ids.map((id) => [id, -1]));
    sigma.set(source, 1);
    dist.set(source, 0);
    const queue = [source];
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      stack.push(current);
      for (const link of adj.get(current)) {
        if (dist.get(link.to) < 0) {
          dist.set(link.to, dist.get(current) + 1);
          queue.push(link.to);
        }
        if (dist.get(link.to) === dist.get(current) + 1) {
          sigma.set(link.to, sigma.get(link.to) + sigma.get(current));
          predecessors.get(link.to).push(current);
        }
      }
    }
    const delta = new Map(ids.map((id) => [id, 0]));
    while (stack.length > 0) {
      const current = stack.pop();
      for (const predecessor of predecessors.get(current)) {
        const share = (sigma.get(predecessor) / sigma.get(current)) * (1 + delta.get(current));
        delta.set(predecessor, delta.get(predecessor) + share);
      }
      if (current !== source) {
        scores.set(current, scores.get(current) + delta.get(current));
      }
    }
  }
  const n = ids.length;
  if (options.normalized !== false && n > 2) {
    const scale = 1 / ((n - 1) * (n - 2));
    for (const id of ids) {
      scores.set(id, scores.get(id) * scale);
    }
  }
  return sortedScores(scores);
}
export function closenessCentrality(store, options = {}) {
  const { adj } = adjacency(store, { ...options, direction: options.direction || "out" });
  const scores = new Map();
  for (const source of store.nodes.keys()) {
    const dist = new Map([[source, 0]]);
    const queue = [source];
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      for (const link of adj.get(current)) {
        if (!dist.has(link.to)) {
          dist.set(link.to, dist.get(current) + 1);
          queue.push(link.to);
        }
      }
    }
    let total = 0;
    for (const [id, d] of dist) {
      if (id !== source) {
        total += d;
      }
    }
    const reached = dist.size - 1;
    const score = total > 0 ? (reached / total) * (reached / Math.max(1, store.nodeCount - 1)) : 0;
    scores.set(source, score);
  }
  return sortedScores(scores);
}
export function triangleCount(store, options = {}) {
  const { adj } = adjacency(store, { ...options, direction: "both" });
  const neighborSets = new Map();
  for (const [id, links] of adj) {
    neighborSets.set(id, new Set(links.map((link) => link.to).filter((to) => to !== id)));
  }
  const perNode = new Map();
  let total = 0;
  for (const id of store.nodes.keys()) {
    const neighbors = [...neighborSets.get(id)];
    let count = 0;
    for (let i = 0; i < neighbors.length; i++) {
      for (let j = i + 1; j < neighbors.length; j++) {
        if (neighborSets.get(neighbors[i]).has(neighbors[j])) {
          count++;
        }
      }
    }
    perNode.set(id, count);
    total += count;
  }
  return { total: total / 3, perNode: sortedScores(perNode) };
}
export function clusteringCoefficient(store, options = {}) {
  const { adj } = adjacency(store, { ...options, direction: "both" });
  const neighborSets = new Map();
  for (const [id, links] of adj) {
    neighborSets.set(id, new Set(links.map((link) => link.to).filter((to) => to !== id)));
  }
  const scores = new Map();
  for (const id of store.nodes.keys()) {
    const neighbors = [...neighborSets.get(id)];
    const k = neighbors.length;
    if (k < 2) {
      scores.set(id, 0);
      continue;
    }
    let links = 0;
    for (let i = 0; i < neighbors.length; i++) {
      for (let j = i + 1; j < neighbors.length; j++) {
        if (neighborSets.get(neighbors[i]).has(neighbors[j])) {
          links++;
        }
      }
    }
    scores.set(id, (2 * links) / (k * (k - 1)));
  }
  const values = [...scores.values()];
  const average = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  return { average, perNode: sortedScores(scores) };
}
export function weaklyConnectedComponents(store, options = {}) {
  const { adj } = adjacency(store, { ...options, direction: "both" });
  const seen = new Set();
  const components = [];
  for (const id of store.nodes.keys()) {
    if (seen.has(id)) {
      continue;
    }
    const component = [];
    const queue = [id];
    seen.add(id);
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      component.push(current);
      for (const link of adj.get(current)) {
        if (!seen.has(link.to)) {
          seen.add(link.to);
          queue.push(link.to);
        }
      }
    }
    components.push(component.sort());
  }
  components.sort((a, b) => b.length - a.length);
  return components;
}
export function stronglyConnectedComponents(store, options = {}) {
  const { adj, reverse } = adjacency(store, { ...options, direction: "out" });
  const visited = new Set();
  const finishOrder = [];
  const visit = (id) => {
    visited.add(id);
    for (const link of adj.get(id)) {
      if (!visited.has(link.to)) {
        visit(link.to);
      }
    }
    finishOrder.push(id);
  };
  for (const id of store.nodes.keys()) {
    if (!visited.has(id)) {
      visit(id);
    }
  }
  const assigned = new Set();
  const components = [];
  for (let i = finishOrder.length - 1; i >= 0; i--) {
    const start = finishOrder[i];
    if (assigned.has(start)) {
      continue;
    }
    const component = [];
    const stack = [start];
    assigned.add(start);
    while (stack.length > 0) {
      const current = stack.pop();
      component.push(current);
      for (const link of reverse.get(current)) {
        if (!assigned.has(link.to)) {
          assigned.add(link.to);
          stack.push(link.to);
        }
      }
    }
    components.push(component.sort());
  }
  components.sort((a, b) => b.length - a.length);
  return components;
}
export function kCore(store, k, options = {}) {
  const { adj } = adjacency(store, { ...options, direction: "both" });
  const degree = new Map();
  const alive = new Set(store.nodes.keys());
  for (const id of alive) {
    const neighbors = new Set(adj.get(id).map((link) => link.to).filter((to) => to !== id));
    degree.set(id, neighbors.size);
  }
  const queue = [...alive].filter((id) => degree.get(id) < k);
  let head = 0;
  const neighborSets = new Map();
  for (const id of alive) {
    neighborSets.set(id, new Set(adj.get(id).map((link) => link.to).filter((to) => to !== id)));
  }
  while (head < queue.length) {
    const current = queue[head++];
    if (!alive.has(current)) {
      continue;
    }
    alive.delete(current);
    for (const neighbor of neighborSets.get(current)) {
      if (alive.has(neighbor)) {
        degree.set(neighbor, degree.get(neighbor) - 1);
        if (degree.get(neighbor) < k) {
          queue.push(neighbor);
        }
      }
    }
  }
  return [...alive].sort();
}
export function jaccardSimilarity(store, aId, bId, options = {}) {
  const { adj } = adjacency(store, { ...options, direction: "both" });
  const a = new Set((adj.get(String(aId)) || []).map((link) => link.to));
  const b = new Set((adj.get(String(bId)) || []).map((link) => link.to));
  a.delete(String(aId));
  b.delete(String(bId));
  let intersection = 0;
  for (const id of a) {
    if (b.has(id)) {
      intersection++;
    }
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
export function adamicAdar(store, aId, bId, options = {}) {
  const { adj } = adjacency(store, { ...options, direction: "both" });
  const a = new Set((adj.get(String(aId)) || []).map((link) => link.to));
  const b = new Set((adj.get(String(bId)) || []).map((link) => link.to));
  let score = 0;
  for (const id of a) {
    if (b.has(id)) {
      const degree = new Set(adj.get(id).map((link) => link.to)).size;
      if (degree > 1) {
        score += 1 / Math.log(degree);
      }
    }
  }
  return score;
}
