const R = 6371008.8;
const DEG = Math.PI / 180;
function haversine(a, b) {
  const dLat = (b.lat - a.lat) * DEG;
  const dLon = (b.lon - a.lon) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearingDeg(a, b) {
  const lat1 = a.lat * DEG;
  const lat2 = b.lat * DEG;
  const dLon = (b.lon - a.lon) * DEG;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) / DEG) + 360) % 360;
}
export const ROAD_SPEEDS_KMH = {
  motorway: 110,
  trunk: 90,
  primary: 70,
  secondary: 60,
  tertiary: 50,
  residential: 30,
  living_street: 15,
  service: 20,
  track: 15,
  path: 5,
  footway: 5,
  cycleway: 18,
  pedestrian: 5,
  unclassified: 40,
};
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
    this._bubbleUp(this.items.length - 1);
  }
  pop() {
    if (!this.items.length) return undefined;
    const top = this.items[0];
    const lastItem = this.items.pop();
    const lastPriority = this.priorities.pop();
    if (this.items.length) {
      this.items[0] = lastItem;
      this.priorities[0] = lastPriority;
      this._sinkDown(0);
    }
    return top;
  }
  peek() {
    return this.items[0];
  }
  _bubbleUp(i) {
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (this.priorities[parent] <= this.priorities[i]) break;
      this._swap(i, parent);
      i = parent;
    }
  }
  _sinkDown(i) {
    const n = this.items.length;
    while (true) {
      const left = 2 * i + 1;
      const right = 2 * i + 2;
      let smallest = i;
      if (left < n && this.priorities[left] < this.priorities[smallest]) smallest = left;
      if (right < n && this.priorities[right] < this.priorities[smallest]) smallest = right;
      if (smallest === i) break;
      this._swap(i, smallest);
      i = smallest;
    }
  }
  _swap(a, b) {
    [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
    [this.priorities[a], this.priorities[b]] = [this.priorities[b], this.priorities[a]];
  }
}
export class RoadGraph {
  constructor() {
    this.nodes = new Map();
    this.adjacency = new Map();
    this.edges = [];
  }
  addNode(id, lat, lon, props = {}) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new TypeError("node lat/lon must be finite");
    this.nodes.set(id, { id, lat, lon, ...props });
    if (!this.adjacency.has(id)) this.adjacency.set(id, []);
    return this;
  }
  hasNode(id) {
    return this.nodes.has(id);
  }
  getNode(id) {
    return this.nodes.get(id);
  }
  addEdge(from, to, opts = {}) {
    if (!this.nodes.has(from)) throw new RangeError(`unknown node ${from}`);
    if (!this.nodes.has(to)) throw new RangeError(`unknown node ${to}`);
    const a = this.nodes.get(from);
    const b = this.nodes.get(to);
    const distanceMeters = opts.distanceMeters ?? haversine(a, b);
    const roadClass = opts.roadClass ?? "residential";
    const speedKmh = opts.speedKmh ?? ROAD_SPEEDS_KMH[roadClass] ?? 40;
    const durationSeconds = opts.durationSeconds ?? distanceMeters / (speedKmh / 3.6);
    const edge = {
      from,
      to,
      distanceMeters,
      durationSeconds,
      speedKmh,
      roadClass,
      name: opts.name ?? null,
      oneway: Boolean(opts.oneway),
      toll: Boolean(opts.toll),
      surface: opts.surface ?? "paved",
      geometry: opts.geometry ?? [
        [a.lon, a.lat],
        [b.lon, b.lat],
      ],
    };
    this.edges.push(edge);
    this.adjacency.get(from).push(edge);
    if (!edge.oneway) {
      const reverse = { ...edge, from: to, to: from, geometry: edge.geometry.slice().reverse() };
      this.adjacency.get(to).push(reverse);
    }
    return edge;
  }
  addWay(nodeIds, opts = {}) {
    for (let i = 1; i < nodeIds.length; i++) this.addEdge(nodeIds[i - 1], nodeIds[i], opts);
    return this;
  }
  neighbors(id) {
    return this.adjacency.get(id) ?? [];
  }
  nearestNode(lat, lon) {
    let best = null;
    let bestDist = Infinity;
    for (const node of this.nodes.values()) {
      const d = haversine({ lat, lon }, node);
      if (d < bestDist) {
        bestDist = d;
        best = node;
      }
    }
    return best ? { node: best, distanceMeters: bestDist } : null;
  }
  nodeCount() {
    return this.nodes.size;
  }
  edgeCount() {
    return this.edges.length;
  }
  static fromGeoJson(doc, opts = {}) {
    const graph = new RoadGraph();
    const features = doc.type === "FeatureCollection" ? doc.features : [doc];
    const nodeKey = (lon, lat) => `${lon.toFixed(7)},${lat.toFixed(7)}`;
    let counter = 0;
    const ensureNode = (lon, lat) => {
      const key = nodeKey(lon, lat);
      if (!graph.nodes.has(key)) graph.addNode(key, lat, lon);
      return key;
    };
    for (const feature of features) {
      const geom = feature.geometry;
      if (!geom) continue;
      const lines = geom.type === "LineString" ? [geom.coordinates] : geom.type === "MultiLineString" ? geom.coordinates : [];
      const props = feature.properties ?? {};
      for (const line of lines) {
        const ids = line.map(([lon, lat]) => ensureNode(lon, lat));
        graph.addWay(ids, {
          roadClass: props.highway ?? props.roadClass ?? opts.roadClass ?? "residential",
          name: props.name ?? null,
          oneway: props.oneway === true || props.oneway === "yes",
          speedKmh: props.maxspeed ? Number(props.maxspeed) : undefined,
        });
        counter++;
      }
    }
    void counter;
    return graph;
  }
  toGeoJson() {
    return {
      type: "FeatureCollection",
      features: this.edges.map((e) => ({
        type: "Feature",
        geometry: { type: "LineString", coordinates: e.geometry },
        properties: { name: e.name, highway: e.roadClass, oneway: e.oneway, distanceMeters: e.distanceMeters },
      })),
    };
  }
}
function edgeCost(edge, weight) {
  if (typeof weight === "function") return weight(edge);
  if (weight === "time" || weight === "duration") return edge.durationSeconds;
  if (weight === "distance") return edge.distanceMeters;
  if (weight === "balanced") return edge.durationSeconds + edge.distanceMeters / 100;
  throw new RangeError(`unknown weight ${weight}`);
}
function reconstruct(prev, edgeTo, startId, goalId, graph) {
  const path = [];
  const edges = [];
  let current = goalId;
  while (current !== undefined) {
    path.push(current);
    if (current === startId) break;
    const edge = edgeTo.get(current);
    if (edge) edges.push(edge);
    current = prev.get(current);
  }
  path.reverse();
  edges.reverse();
  const distanceMeters = edges.reduce((s, e) => s + e.distanceMeters, 0);
  const durationSeconds = edges.reduce((s, e) => s + e.durationSeconds, 0);
  const coordinates = [];
  edges.forEach((edge, idx) => {
    const geom = edge.geometry;
    if (idx === 0) coordinates.push(...geom);
    else coordinates.push(...geom.slice(1));
  });
  if (!edges.length && graph.nodes.has(startId)) {
    const n = graph.nodes.get(startId);
    coordinates.push([n.lon, n.lat]);
  }
  return { path, edges, distanceMeters, durationSeconds, coordinates };
}
export function dijkstra(graph, startId, goalId = null, weight = "time") {
  if (!graph.nodes.has(startId)) throw new RangeError(`unknown start ${startId}`);
  if (goalId !== null && !graph.nodes.has(goalId)) throw new RangeError(`unknown goal ${goalId}`);
  const dist = new Map();
  const prev = new Map();
  const edgeTo = new Map();
  const visited = new Set();
  const heap = new MinHeap();
  dist.set(startId, 0);
  heap.push(startId, 0);
  while (heap.size) {
    const current = heap.pop();
    if (visited.has(current)) continue;
    visited.add(current);
    if (current === goalId) break;
    const currentDist = dist.get(current);
    for (const edge of graph.neighbors(current)) {
      const nextDist = currentDist + edgeCost(edge, weight);
      if (nextDist < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, nextDist);
        prev.set(edge.to, current);
        edgeTo.set(edge.to, edge);
        heap.push(edge.to, nextDist);
      }
    }
  }
  if (goalId === null) return { distances: dist, prev, edgeTo, visited };
  if (!dist.has(goalId)) return null;
  const route = reconstruct(prev, edgeTo, startId, goalId, graph);
  return { ...route, cost: dist.get(goalId), weight, algorithm: "dijkstra" };
}
export function aStar(graph, startId, goalId, weight = "time") {
  if (!graph.nodes.has(startId)) throw new RangeError(`unknown start ${startId}`);
  if (!graph.nodes.has(goalId)) throw new RangeError(`unknown goal ${goalId}`);
  const goal = graph.nodes.get(goalId);
  const maxSpeedMs = Math.max(...Object.values(ROAD_SPEEDS_KMH)) / 3.6;
  const heuristic = (id) => {
    const node = graph.nodes.get(id);
    const straight = haversine(node, goal);
    if (weight === "distance") return straight;
    if (typeof weight === "function") return 0;
    return straight / maxSpeedMs;
  };
  const gScore = new Map([[startId, 0]]);
  const prev = new Map();
  const edgeTo = new Map();
  const closed = new Set();
  const heap = new MinHeap();
  heap.push(startId, heuristic(startId));
  let explored = 0;
  while (heap.size) {
    const current = heap.pop();
    if (closed.has(current)) continue;
    closed.add(current);
    explored++;
    if (current === goalId) break;
    for (const edge of graph.neighbors(current)) {
      const tentative = gScore.get(current) + edgeCost(edge, weight);
      if (tentative < (gScore.get(edge.to) ?? Infinity)) {
        gScore.set(edge.to, tentative);
        prev.set(edge.to, current);
        edgeTo.set(edge.to, edge);
        heap.push(edge.to, tentative + heuristic(edge.to));
      }
    }
  }
  if (!gScore.has(goalId)) return null;
  const route = reconstruct(prev, edgeTo, startId, goalId, graph);
  return { ...route, cost: gScore.get(goalId), weight, algorithm: "astar", explored };
}
export function bidirectionalDijkstra(graph, startId, goalId, weight = "time") {
  const reverseAdj = new Map();
  for (const id of graph.nodes.keys()) reverseAdj.set(id, []);
  for (const [from, edges] of graph.adjacency) {
    for (const edge of edges) reverseAdj.get(edge.to).push({ ...edge, from: edge.to, to: from, _original: edge });
  }
  const distF = new Map([[startId, 0]]);
  const distB = new Map([[goalId, 0]]);
  const prevF = new Map();
  const prevB = new Map();
  const edgeF = new Map();
  const edgeB = new Map();
  const heapF = new MinHeap();
  const heapB = new MinHeap();
  heapF.push(startId, 0);
  heapB.push(goalId, 0);
  let best = Infinity;
  let meeting = null;
  const visitedF = new Set();
  const visitedB = new Set();
  while (heapF.size && heapB.size) {
    const topF = distF.get(heapF.peek()) ?? Infinity;
    const topB = distB.get(heapB.peek()) ?? Infinity;
    if (topF + topB >= best) break;
    if (topF <= topB) {
      const current = heapF.pop();
      if (visitedF.has(current)) continue;
      visitedF.add(current);
      if (distB.has(current) && distF.get(current) + distB.get(current) < best) {
        best = distF.get(current) + distB.get(current);
        meeting = current;
      }
      for (const edge of graph.neighbors(current)) {
        const nd = distF.get(current) + edgeCost(edge, weight);
        if (nd < (distF.get(edge.to) ?? Infinity)) {
          distF.set(edge.to, nd);
          prevF.set(edge.to, current);
          edgeF.set(edge.to, edge);
          heapF.push(edge.to, nd);
        }
      }
    } else {
      const current = heapB.pop();
      if (visitedB.has(current)) continue;
      visitedB.add(current);
      if (distF.has(current) && distF.get(current) + distB.get(current) < best) {
        best = distF.get(current) + distB.get(current);
        meeting = current;
      }
      for (const edge of reverseAdj.get(current) ?? []) {
        const nd = distB.get(current) + edgeCost(edge._original, weight);
        if (nd < (distB.get(edge.to) ?? Infinity)) {
          distB.set(edge.to, nd);
          prevB.set(edge.to, current);
          edgeB.set(edge.to, edge._original);
          heapB.push(edge.to, nd);
        }
      }
    }
  }
  if (meeting === null) return null;
  const pathF = [];
  let cur = meeting;
  const edgesF = [];
  while (cur !== undefined) {
    pathF.push(cur);
    if (cur === startId) break;
    if (edgeF.get(cur)) edgesF.push(edgeF.get(cur));
    cur = prevF.get(cur);
  }
  pathF.reverse();
  edgesF.reverse();
  const pathB = [];
  const edgesB = [];
  cur = meeting;
  while (cur !== goalId) {
    const next = prevB.get(cur);
    if (next === undefined) break;
    if (edgeB.get(cur)) edgesB.push(edgeB.get(cur));
    pathB.push(next);
    cur = next;
  }
  const edges = [...edgesF, ...edgesB];
  const coordinates = [];
  edges.forEach((edge, idx) => {
    if (idx === 0) coordinates.push(...edge.geometry);
    else coordinates.push(...edge.geometry.slice(1));
  });
  return {
    path: [...pathF, ...pathB],
    edges,
    cost: best,
    distanceMeters: edges.reduce((s, e) => s + e.distanceMeters, 0),
    durationSeconds: edges.reduce((s, e) => s + e.durationSeconds, 0),
    coordinates,
    algorithm: "bidirectional-dijkstra",
    weight,
  };
}
export function routeBetweenPoints(graph, fromLatLon, toLatLon, opts = {}) {
  const start = graph.nearestNode(fromLatLon.lat, fromLatLon.lon);
  const goal = graph.nearestNode(toLatLon.lat, toLatLon.lon);
  if (!start || !goal) return null;
  const algorithm = opts.algorithm ?? "astar";
  const weight = opts.weight ?? "time";
  const route = algorithm === "dijkstra" ? dijkstra(graph, start.node.id, goal.node.id, weight) : aStar(graph, start.node.id, goal.node.id, weight);
  if (!route) return null;
  return { ...route, snappedStart: start, snappedGoal: goal };
}
export function turnInstruction(turnDegrees) {
  const abs = Math.abs(turnDegrees);
  if (abs < 15) return "continue straight";
  if (abs >= 165) return "make a U-turn";
  const side = turnDegrees > 0 ? "right" : "left";
  if (abs < 45) return `turn slightly ${side}`;
  if (abs < 120) return `turn ${side}`;
  return `turn sharply ${side}`;
}
export function compassDirection(bearing) {
  const names = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
  return names[Math.round(((bearing % 360) + 360) % 360 / 45) % 8];
}
export function formatDistance(meters) {
  if (meters < 20) return `${Math.round(meters)} m`;
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}
export function formatDuration(seconds) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}
export function turnByTurn(graph, route) {
  if (!route || !route.path.length) return [];
  const instructions = [];
  const nodes = route.path.map((id) => graph.nodes.get(id));
  let cumulativeDistance = 0;
  let cumulativeDuration = 0;
  if (nodes.length === 1) {
    return [{ type: "arrive", text: "You have arrived", distanceMeters: 0, durationSeconds: 0, at: nodes[0] }];
  }
  const firstBearing = bearingDeg(nodes[0], nodes[1]);
  const firstName = route.edges[0]?.name;
  instructions.push({
    type: "depart",
    text: `Head ${compassDirection(firstBearing)}${firstName ? ` on ${firstName}` : ""}`,
    bearing: firstBearing,
    distanceMeters: 0,
    durationSeconds: 0,
    at: nodes[0],
    roadName: firstName ?? null,
  });
  let segmentStart = 0;
  for (let i = 1; i < nodes.length - 1; i++) {
    const edgeIn = route.edges[i - 1];
    const edgeOut = route.edges[i];
    cumulativeDistance += edgeIn.distanceMeters;
    cumulativeDuration += edgeIn.durationSeconds;
    const inBearing = bearingDeg(nodes[i - 1], nodes[i]);
    const outBearing = bearingDeg(nodes[i], nodes[i + 1]);
    let turn = outBearing - inBearing;
    if (turn > 180) turn -= 360;
    if (turn < -180) turn += 360;
    const nameChanged = (edgeIn.name ?? null) !== (edgeOut.name ?? null);
    if (Math.abs(turn) >= 15 || nameChanged) {
      const segmentDistance = route.edges.slice(segmentStart, i).reduce((s, e) => s + e.distanceMeters, 0);
      const verb = Math.abs(turn) < 15 ? "Continue" : capitalize(turnInstruction(turn));
      const onto = edgeOut.name ? ` onto ${edgeOut.name}` : "";
      instructions.push({
        type: Math.abs(turn) < 15 ? "continue" : turn > 0 ? "turn-right" : "turn-left",
        text: `${verb}${onto}`,
        turnDegrees: turn,
        bearing: outBearing,
        distanceMeters: cumulativeDistance,
        durationSeconds: cumulativeDuration,
        segmentDistanceMeters: segmentDistance,
        at: nodes[i],
        roadName: edgeOut.name ?? null,
      });
      segmentStart = i;
    }
  }
  const lastEdge = route.edges[route.edges.length - 1];
  cumulativeDistance += lastEdge.distanceMeters;
  cumulativeDuration += lastEdge.durationSeconds;
  instructions.push({
    type: "arrive",
    text: "You have arrived at your destination",
    distanceMeters: cumulativeDistance,
    durationSeconds: cumulativeDuration,
    at: nodes[nodes.length - 1],
    roadName: lastEdge.name ?? null,
  });
  return instructions;
}
function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
export function isochrone(graph, startId, budgetSeconds, weight = "time") {
  const { distances } = dijkstra(graph, startId, null, weight);
  const reachable = [];
  for (const [id, cost] of distances) {
    if (cost <= budgetSeconds) reachable.push({ node: graph.nodes.get(id), cost });
  }
  reachable.sort((a, b) => a.cost - b.cost);
  const points = reachable.map((r) => [r.node.lon, r.node.lat]);
  const hull = convexHullLonLat(points);
  return {
    budgetSeconds,
    reachableCount: reachable.length,
    reachable,
    polygon: hull.length >= 3 ? [[...hull, hull[0]]] : [],
    bbox: points.length ? bboxOf(points) : null,
  };
}
function bboxOf(points) {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of points) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return { minLon, minLat, maxLon, maxLat };
}
function convexHullLonLat(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const unique = pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
  if (unique.length <= 2) return unique;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
export function multiStopRoute(graph, stopIds, weight = "time") {
  const legs = [];
  let totalDistance = 0;
  let totalDuration = 0;
  let totalCost = 0;
  const fullPath = [];
  const fullCoordinates = [];
  for (let i = 1; i < stopIds.length; i++) {
    const leg = aStar(graph, stopIds[i - 1], stopIds[i], weight);
    if (!leg) return null;
    legs.push(leg);
    totalDistance += leg.distanceMeters;
    totalDuration += leg.durationSeconds;
    totalCost += leg.cost;
    if (i === 1) fullPath.push(...leg.path);
    else fullPath.push(...leg.path.slice(1));
    if (i === 1) fullCoordinates.push(...leg.coordinates);
    else fullCoordinates.push(...leg.coordinates.slice(1));
  }
  return { legs, path: fullPath, coordinates: fullCoordinates, distanceMeters: totalDistance, durationSeconds: totalDuration, cost: totalCost };
}
export function nearestNeighborTsp(graph, startId, stopIds, weight = "time") {
  const remaining = new Set(stopIds);
  const order = [startId];
  let current = startId;
  while (remaining.size) {
    let best = null;
    let bestCost = Infinity;
    for (const candidate of remaining) {
      const route = dijkstra(graph, current, candidate, weight);
      if (route && route.cost < bestCost) {
        bestCost = route.cost;
        best = candidate;
      }
    }
    if (best === null) return null;
    order.push(best);
    remaining.delete(best);
    current = best;
  }
  const route = multiStopRoute(graph, order, weight);
  return { order, route };
}
export function gridGraph(rows, cols, originLat = 52.0, originLon = 21.0, spacingMeters = 500, opts = {}) {
  const graph = new RoadGraph();
  const dLat = spacingMeters / 111320;
  const dLon = spacingMeters / (111320 * Math.cos(originLat * DEG));
  const id = (r, c) => `${r},${c}`;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      graph.addNode(id(r, c), originLat + r * dLat, originLon + c * dLon);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols) graph.addEdge(id(r, c), id(r, c + 1), { roadClass: opts.roadClass ?? "residential", name: opts.horizontalName ?? `Row ${r} Street` });
      if (r + 1 < rows) graph.addEdge(id(r, c), id(r + 1, c), { roadClass: opts.roadClass ?? "residential", name: opts.verticalName ?? `Column ${c} Avenue` });
    }
  }
  return graph;
}
