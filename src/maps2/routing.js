// routing.js — road-graph routing for offline packs: Dijkstra, A*,
// contraction hierarchies (node contraction with shortcut edges and
// bidirectional upward search), nearest-node snapping, isochrones and
// turn-by-turn instruction synthesis. No dependencies.

import { haversineMeters, bearingDegrees } from './geo.js';

// --------------------------------------------------------------------- graph

export function createGraph() {
  return { nodes: new Map(), adjacency: new Map(), reverse: new Map(), edges: [] };
}

export function addNode(graph, id, lon, lat, extra = {}) {
  const node = { id, lon, lat, ...extra };
  graph.nodes.set(id, node);
  if (!graph.adjacency.has(id)) graph.adjacency.set(id, []);
  if (!graph.reverse.has(id)) graph.reverse.set(id, []);
  return node;
}

function pushEdge(graph, edge) {
  graph.edges.push(edge);
  if (!graph.adjacency.has(edge.from)) graph.adjacency.set(edge.from, []);
  if (!graph.reverse.has(edge.to)) graph.reverse.set(edge.to, []);
  graph.adjacency.get(edge.from).push(edge);
  graph.reverse.get(edge.to).push(edge);
  return edge;
}

/**
 * Add a directed edge; pass oneway:false (default true for roads is
 * caller-controlled) to also add the reverse direction. Weight defaults
 * to travel seconds from distance/speed, else distance in meters.
 */
export function addEdge(graph, from, to, options = {}) {
  if (!graph.nodes.has(from)) throw new RangeError(`addEdge: unknown node ${from}`);
  if (!graph.nodes.has(to)) throw new RangeError(`addEdge: unknown node ${to}`);
  const a = graph.nodes.get(from);
  const b = graph.nodes.get(to);
  const distance = options.distance
    ?? haversineMeters(a.lon, a.lat, b.lon, b.lat);
  const speedKmh = options.speedKmh ?? 50;
  const weight = options.weight ?? distance / (speedKmh * 1000 / 3600);
  const edge = {
    id: options.id ?? graph.edges.length,
    from,
    to,
    weight,
    distance,
    speedKmh,
    name: options.name ?? null,
    roadClass: options.roadClass ?? null,
    via: options.via ?? null,
    shortcut: Boolean(options.shortcut),
  };
  pushEdge(graph, edge);
  if (options.oneway === false) {
    pushEdge(graph, {
      ...edge,
      id: `${edge.id}:rev`,
      from: to,
      to: from,
    });
  }
  return edge;
}

export function buildGraph(nodes, edges) {
  const graph = createGraph();
  for (const node of nodes) {
    addNode(graph, node.id, node.lon, node.lat, node);
  }
  for (const edge of edges) {
    const { from, to, ...options } = edge;
    addEdge(graph, from, to, options);
  }
  return graph;
}

export function validateGraph(graph) {
  const errors = [];
  for (const edge of graph.edges) {
    if (!graph.nodes.has(edge.from)) errors.push(`edge ${edge.id}: missing from-node`);
    if (!graph.nodes.has(edge.to)) errors.push(`edge ${edge.id}: missing to-node`);
    if (!(edge.weight >= 0)) errors.push(`edge ${edge.id}: negative weight`);
    if (edge.from === edge.to) errors.push(`edge ${edge.id}: self-loop`);
  }
  for (const id of graph.nodes.keys()) {
    if (!graph.adjacency.get(id)?.length && !graph.reverse.get(id)?.length) {
      errors.push(`node ${id}: isolated`);
    }
  }
  return errors;
}

export function graphStats(graph) {
  const degrees = [...graph.nodes.keys()].map(
    (id) => (graph.adjacency.get(id)?.length ?? 0)
      + (graph.reverse.get(id)?.length ?? 0),
  );
  return {
    nodeCount: graph.nodes.size,
    edgeCount: graph.edges.length,
    averageDegree: degrees.length
      ? degrees.reduce((s, d) => s + d, 0) / degrees.length
      : 0,
    maxDegree: degrees.length ? Math.max(...degrees) : 0,
  };
}

// ----------------------------------------------------------------- heap util

export class MinHeap {
  constructor() {
    this.items = [];
    this.priorities = [];
  }

  get size() {
    return this.items.length;
  }

  push(item, priority) {
    this.items.push(item);
    this.priorities.push(priority);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.priorities[parent] <= this.priorities[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop() {
    if (!this.items.length) return undefined;
    const top = this.items[0];
    const lastItem = this.items.pop();
    const lastPriority = this.priorities.pop();
    if (this.items.length) {
      this.items[0] = lastItem;
      this.priorities[0] = lastPriority;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.items.length
          && this.priorities[left] < this.priorities[smallest]) smallest = left;
        if (right < this.items.length
          && this.priorities[right] < this.priorities[smallest]) smallest = right;
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }

  swap(a, b) {
    [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
    [this.priorities[a], this.priorities[b]]
      = [this.priorities[b], this.priorities[a]];
  }
}

// ------------------------------------------------------------------ Dijkstra

function reconstructPath(previous, start, end) {
  if (start === end) return { nodes: [start], edges: [] };
  if (!previous.has(end)) return null;
  const nodes = [end];
  const edges = [];
  let current = end;
  while (current !== start) {
    const step = previous.get(current);
    if (!step) return null;
    edges.unshift(step.edge);
    current = step.from;
    nodes.unshift(current);
  }
  return { nodes, edges };
}

function summarizeRoute(graph, path, cost) {
  if (!path) return null;
  const distance = path.edges.reduce((s, e) => s + (e.distance ?? 0), 0);
  return {
    nodes: path.nodes,
    edges: path.edges,
    cost,
    distance,
    durationSeconds: cost,
    coordinates: path.nodes.map((id) => {
      const node = graph.nodes.get(id);
      return [node.lon, node.lat];
    }),
  };
}

/**
 * Dijkstra from `start`. With `end`, stops once settled and returns a
 * route; without, returns full distance/previous maps (for isochrones).
 * `edgeFilter(edge)` can exclude edges (closures, vehicle profile).
 */
export function dijkstra(graph, start, { end = null, edgeFilter = null, maxCost = Infinity } = {}) {
  if (!graph.nodes.has(start)) throw new RangeError(`dijkstra: unknown node ${start}`);
  const distances = new Map([[start, 0]]);
  const previous = new Map();
  const settled = new Set();
  const heap = new MinHeap();
  heap.push(start, 0);
  while (heap.size) {
    const node = heap.pop();
    if (settled.has(node)) continue;
    settled.add(node);
    const dist = distances.get(node);
    if (dist > maxCost) break;
    if (end !== null && node === end) break;
    for (const edge of graph.adjacency.get(node) ?? []) {
      if (edgeFilter && !edgeFilter(edge)) continue;
      const next = dist + edge.weight;
      if (next < (distances.get(edge.to) ?? Infinity)) {
        distances.set(edge.to, next);
        previous.set(edge.to, { from: node, edge });
        heap.push(edge.to, next);
      }
    }
  }
  const result = { distances, previous, settledCount: settled.size };
  if (end !== null) {
    result.route = distances.has(end)
      ? summarizeRoute(graph, reconstructPath(previous, start, end), distances.get(end))
      : null;
  }
  return result;
}

/** A* with a haversine / max-speed admissible heuristic by default. */
export function astar(graph, start, end, { edgeFilter = null, heuristic = null } = {}) {
  if (!graph.nodes.has(start) || !graph.nodes.has(end)) {
    throw new RangeError('astar: unknown start or end node');
  }
  const target = graph.nodes.get(end);
  const maxSpeedMs = Math.max(
    1,
    ...graph.edges.map((e) => (e.speedKmh ?? 50) * 1000 / 3600),
  );
  const h = heuristic ?? ((id) => {
    const node = graph.nodes.get(id);
    return haversineMeters(node.lon, node.lat, target.lon, target.lat) / maxSpeedMs;
  });
  const gScore = new Map([[start, 0]]);
  const previous = new Map();
  const settled = new Set();
  const heap = new MinHeap();
  heap.push(start, h(start));
  while (heap.size) {
    const node = heap.pop();
    if (settled.has(node)) continue;
    settled.add(node);
    if (node === end) break;
    const dist = gScore.get(node);
    for (const edge of graph.adjacency.get(node) ?? []) {
      if (edgeFilter && !edgeFilter(edge)) continue;
      const next = dist + edge.weight;
      if (next < (gScore.get(edge.to) ?? Infinity)) {
        gScore.set(edge.to, next);
        previous.set(edge.to, { from: node, edge });
        heap.push(edge.to, next + h(edge.to));
      }
    }
  }
  return {
    route: gScore.has(end)
      ? summarizeRoute(graph, reconstructPath(previous, start, end), gScore.get(end))
      : null,
    settledCount: settled.size,
  };
}

export function shortestPath(graph, start, end, { algorithm = 'astar', ...options } = {}) {
  if (algorithm === 'dijkstra') return dijkstra(graph, start, { end, ...options }).route;
  if (algorithm === 'astar') return astar(graph, start, end, options).route;
  throw new RangeError(`shortestPath: unknown algorithm ${algorithm}`);
}

export function nearestNode(graph, lon, lat, { maxDistanceM = Infinity } = {}) {
  let best = null;
  for (const node of graph.nodes.values()) {
    const distance = haversineMeters(lon, lat, node.lon, node.lat);
    if (!best || distance < best.distance) best = { node, distance };
  }
  if (!best || best.distance > maxDistanceM) return null;
  return best;
}

/** Nodes/edges reachable within maxCost (seconds) of start. */
export function isochrone(graph, start, maxCost) {
  const { distances } = dijkstra(graph, start, { maxCost });
  const nodes = [...distances.entries()]
    .filter(([, dist]) => dist <= maxCost)
    .map(([id, dist]) => ({ id, cost: dist, ...pickCoords(graph, id) }))
    .sort((a, b) => a.cost - b.cost);
  const reachable = new Set(nodes.map((n) => n.id));
  const frontierEdges = graph.edges.filter(
    (e) => reachable.has(e.from) && !reachable.has(e.to),
  );
  return { nodes, frontierEdges, maxCost };
}

function pickCoords(graph, id) {
  const node = graph.nodes.get(id);
  return { lon: node.lon, lat: node.lat };
}

// ------------------------------------------------------- contraction hierarchy

function bestEdgeWeight(adjacency, from, to, excludeNode = null) {
  let best = Infinity;
  for (const edge of adjacency.get(from) ?? []) {
    if (edge.to === to && edge.via !== excludeNode) {
      best = Math.min(best, edge.weight);
    }
  }
  return best;
}

/**
 * Importance heuristic for contraction order: edge difference
 * (shortcuts added minus edges removed) plus degree. Lower contracts
 * earlier. Witness search is approximated by checking for an existing
 * direct edge that is at least as good as going via the node.
 */
function contractionImportance(graph, nodeId, contracted) {
  const incoming = (graph.reverse.get(nodeId) ?? [])
    .filter((e) => !contracted.has(e.from));
  const outgoing = (graph.adjacency.get(nodeId) ?? [])
    .filter((e) => !contracted.has(e.to));
  let shortcuts = 0;
  for (const inEdge of incoming) {
    for (const outEdge of outgoing) {
      if (inEdge.from === outEdge.to) continue;
      const viaWeight = inEdge.weight + outEdge.weight;
      if (bestEdgeWeight(graph.adjacency, inEdge.from, outEdge.to) > viaWeight) {
        shortcuts++;
      }
    }
  }
  const edgeDifference = shortcuts - (incoming.length + outgoing.length);
  return {
    importance: edgeDifference * 10 + incoming.length + outgoing.length,
    shortcuts,
  };
}

/**
 * Build a contraction hierarchy. Returns { graph, rank, order,
 * shortcuts } where graph is an augmented copy (original edges plus
 * shortcut edges tagged with `via`), rank maps node id -> contraction
 * order (higher = more important), and queries use chQuery().
 * The input graph is not mutated.
 */
export function contractGraph(input) {
  const graph = createGraph();
  for (const node of input.nodes.values()) addNode(graph, node.id, node.lon, node.lat, node);
  for (const edge of input.edges) pushEdge(graph, { ...edge });

  const contracted = new Set();
  const rank = new Map();
  const order = [];
  const shortcuts = [];
  const remaining = new Set(graph.nodes.keys());
  let shortcutId = 0;

  while (remaining.size) {
    // Lazy priority: pick the currently least important node.
    let chosen = null;
    let chosenImportance = Infinity;
    for (const id of remaining) {
      const { importance } = contractionImportance(graph, id, contracted);
      if (importance < chosenImportance) {
        chosenImportance = importance;
        chosen = id;
      }
    }
    const nodeId = chosen;
    const incoming = (graph.reverse.get(nodeId) ?? [])
      .filter((e) => !contracted.has(e.from) && e.from !== nodeId);
    const outgoing = (graph.adjacency.get(nodeId) ?? [])
      .filter((e) => !contracted.has(e.to) && e.to !== nodeId);
    // Keep only the best incoming/outgoing edge per neighbor pair to
    // avoid quadratic duplicate shortcuts on multigraphs.
    const bestIn = new Map();
    for (const e of incoming) {
      if (!bestIn.has(e.from) || e.weight < bestIn.get(e.from).weight) bestIn.set(e.from, e);
    }
    const bestOut = new Map();
    for (const e of outgoing) {
      if (!bestOut.has(e.to) || e.weight < bestOut.get(e.to).weight) bestOut.set(e.to, e);
    }
    for (const inEdge of bestIn.values()) {
      for (const outEdge of bestOut.values()) {
        if (inEdge.from === outEdge.to) continue;
        const viaWeight = inEdge.weight + outEdge.weight;
        const existing = bestEdgeWeight(graph.adjacency, inEdge.from, outEdge.to);
        if (existing <= viaWeight) continue; // witness: no shortcut needed
        const shortcut = {
          id: `shortcut:${shortcutId++}`,
          from: inEdge.from,
          to: outEdge.to,
          weight: viaWeight,
          distance: (inEdge.distance ?? 0) + (outEdge.distance ?? 0),
          speedKmh: Math.max(inEdge.speedKmh ?? 0, outEdge.speedKmh ?? 0),
          name: inEdge.name === outEdge.name ? inEdge.name : null,
          roadClass: inEdge.roadClass,
          via: nodeId,
          shortcut: true,
          childEdges: [inEdge, outEdge],
        };
        pushEdge(graph, shortcut);
        shortcuts.push(shortcut);
      }
    }
    rank.set(nodeId, order.length);
    order.push(nodeId);
    contracted.add(nodeId);
    remaining.delete(nodeId);
  }
  return { graph, rank, order, shortcuts };
}

function upwardSearch(hierarchy, start, direction) {
  const { graph, rank } = hierarchy;
  const distances = new Map([[start, 0]]);
  const previous = new Map();
  const settled = new Set();
  const heap = new MinHeap();
  heap.push(start, 0);
  while (heap.size) {
    const node = heap.pop();
    if (settled.has(node)) continue;
    settled.add(node);
    const dist = distances.get(node);
    const edges = direction === 'forward'
      ? graph.adjacency.get(node) ?? []
      : graph.reverse.get(node) ?? [];
    for (const edge of edges) {
      // Forward: follow edges to higher-ranked nodes. Backward (from
      // the target): follow incoming edges from higher-ranked nodes,
      // i.e. walk the descending half of the path in reverse.
      const next = direction === 'forward' ? edge.to : edge.from;
      if (rank.get(next) <= rank.get(node)) continue;
      const candidate = dist + edge.weight;
      if (candidate < (distances.get(next) ?? Infinity)) {
        distances.set(next, candidate);
        previous.set(next, { from: node, edge });
        heap.push(next, candidate);
      }
    }
  }
  return { distances, previous, settledCount: settled.size };
}

function unpackEdge(edge, out) {
  if (edge.shortcut && edge.childEdges) {
    unpackEdge(edge.childEdges[0], out);
    unpackEdge(edge.childEdges[1], out);
  } else {
    out.push(edge);
  }
}

/** Query a contraction hierarchy; returns a route like shortestPath. */
export function chQuery(hierarchy, start, end) {
  const { graph } = hierarchy;
  if (!graph.nodes.has(start) || !graph.nodes.has(end)) {
    throw new RangeError('chQuery: unknown start or end node');
  }
  if (start === end) return summarizeRoute(graph, { nodes: [start], edges: [] }, 0);
  const forward = upwardSearch(hierarchy, start, 'forward');
  const backward = upwardSearch(hierarchy, end, 'backward');
  // The meeting point may also be start or end themselves when the
  // whole path is monotone; seed those distances explicitly.
  if (!forward.distances.has(start)) forward.distances.set(start, 0);
  if (!backward.distances.has(end)) backward.distances.set(end, 0);
  let meeting = null;
  let best = Infinity;
  for (const [node, distF] of forward.distances) {
    const distB = backward.distances.get(node);
    if (distB === undefined) continue;
    if (distF + distB < best) {
      best = distF + distB;
      meeting = node;
    }
  }
  // Monotone paths where the peak is an endpoint are covered above
  // because both searches include their own start node; but a purely
  // descending path start->...->end is only found by the backward
  // search reaching start, and vice versa. Check those explicitly.
  if (backward.distances.has(start) && backward.distances.get(start) < best) {
    meeting = start;
    best = backward.distances.get(start);
  }
  if (forward.distances.has(end) && forward.distances.get(end) < best) {
    meeting = end;
    best = forward.distances.get(end);
  }
  if (meeting === null || !Number.isFinite(best)) return null;

  const edges = [];
  // Forward half: start -> meeting (previous pointers walk backwards).
  const forwardEdges = [];
  let cursor = meeting;
  while (cursor !== start) {
    const step = forward.previous.get(cursor);
    if (!step) break;
    forwardEdges.unshift(step.edge);
    cursor = step.from;
  }
  edges.push(...forwardEdges);
  // Backward half: meeting -> end. Backward previous pointers go from
  // a node toward the target, each step's edge points at the cursor.
  cursor = meeting;
  while (cursor !== end) {
    const step = backward.previous.get(cursor);
    if (!step) break;
    edges.push(step.edge);
    cursor = step.from;
  }
  const unpacked = [];
  for (const edge of edges) unpackEdge(edge, unpacked);
  const nodes = unpacked.length
    ? [unpacked[0].from, ...unpacked.map((e) => e.to)]
    : [start];
  const cost = unpacked.reduce((s, e) => s + e.weight, 0);
  return summarizeRoute(graph, { nodes, edges: unpacked }, cost);
}

// ---------------------------------------------------------------- instructions

function turnKind(deltaDegrees) {
  const delta = ((deltaDegrees + 540) % 360) - 180;
  const abs = Math.abs(delta);
  if (abs < 25) return 'continue';
  if (abs > 155) return 'u-turn';
  const side = delta > 0 ? 'right' : 'left';
  if (abs < 65) return `slight-${side}`;
  if (abs < 115) return side;
  return `sharp-${side}`;
}

/**
 * Turn-by-turn instructions from a route: consecutive edges with the
 * same name merge into one step; heading changes classify turns.
 */
export function routeInstructions(graph, route) {
  if (!route || !route.edges.length) return [];
  const steps = [];
  let current = null;
  let prevBearing = null;
  for (const edge of route.edges) {
    const from = graph.nodes.get(edge.from);
    const to = graph.nodes.get(edge.to);
    const bearing = bearingDegrees(from.lon, from.lat, to.lon, to.lat);
    const name = edge.name ?? 'unnamed road';
    if (current && current.name === name) {
      current.distance += edge.distance ?? 0;
      current.durationSeconds += edge.weight;
      current.to = edge.to;
    } else {
      const turn = prevBearing === null
        ? 'depart'
        : turnKind(bearing - prevBearing);
      current = {
        instruction: turn === 'depart'
          ? `Head ${compassDirection(bearing)} on ${name}`
          : `${capitalize(turn.replace('-', ' '))} onto ${name}`,
        turn,
        name,
        distance: edge.distance ?? 0,
        durationSeconds: edge.weight,
        from: edge.from,
        to: edge.to,
        bearing,
      };
      steps.push(current);
    }
    prevBearing = bearing;
  }
  steps.push({
    instruction: 'Arrive at destination',
    turn: 'arrive',
    name: null,
    distance: 0,
    durationSeconds: 0,
    from: route.nodes[route.nodes.length - 1],
    to: route.nodes[route.nodes.length - 1],
  });
  return steps;
}

export function compassDirection(bearing) {
  const directions = [
    'north', 'northeast', 'east', 'southeast',
    'south', 'southwest', 'west', 'northwest',
  ];
  return directions[Math.round(((bearing % 360) + 360) % 360 / 45) % 8];
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatDistance(meters) {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} km`;
}

export function formatDuration(seconds) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}
