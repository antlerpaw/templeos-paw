// Road network model: nodes (junctions), directed links, lanes, turns.
// Geometry is planar metres; speeds are km/h at the API boundary and
// metres/second inside travel-time helpers where noted.
import { assertFinite, assertPositive, clamp, kmhToMs } from "./rng.mjs";

export const LINK_CLASSES = {
  motorway: { freeFlowKmh: 110, capacityPerLane: 2200, jamDensityPerLane: 140 },
  arterial: { freeFlowKmh: 60, capacityPerLane: 1800, jamDensityPerLane: 130 },
  collector: { freeFlowKmh: 50, capacityPerLane: 1500, jamDensityPerLane: 125 },
  local: { freeFlowKmh: 30, capacityPerLane: 1000, jamDensityPerLane: 120 },
  ramp: { freeFlowKmh: 50, capacityPerLane: 1600, jamDensityPerLane: 120 },
  cycleway: { freeFlowKmh: 20, capacityPerLane: 2000, jamDensityPerLane: 300 },
  footway: { freeFlowKmh: 5, capacityPerLane: 3000, jamDensityPerLane: 800 },
};

export class TrafficNetwork {
  constructor(name = "network") {
    this.name = name;
    this.nodes = new Map();
    this.links = new Map();
    this.outgoing = new Map();
    this.incoming = new Map();
    this.turns = [];
    this.turnIndex = new Map();
  }

  addNode(id, x = 0, y = 0, options = {}) {
    if (this.nodes.has(id)) throw new Error(`duplicate node ${id}`);
    assertFinite("node.x", x);
    assertFinite("node.y", y);
    const node = {
      id,
      x,
      y,
      kind: options.kind ?? "junction",
      signalized: Boolean(options.signalized),
      zone: options.zone ?? null,
      elevation: options.elevation ?? 0,
      label: options.label ?? String(id),
    };
    this.nodes.set(id, node);
    this.outgoing.set(id, []);
    this.incoming.set(id, []);
    return node;
  }

  ensureNode(id, x = 0, y = 0, options = {}) {
    return this.nodes.get(id) ?? this.addNode(id, x, y, options);
  }

  getNode(id) {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`unknown node ${id}`);
    return node;
  }

  addLink(id, from, to, options = {}) {
    if (this.links.has(id)) throw new Error(`duplicate link ${id}`);
    const a = this.getNode(from);
    const b = this.getNode(to);
    if (from === to && !options.allowLoop) {
      throw new Error(`link ${id} is a self-loop`);
    }
    const cls = LINK_CLASSES[options.roadClass ?? "arterial"];
    if (!cls) throw new Error(`unknown road class ${options.roadClass}`);
    const geometric = Math.hypot(b.x - a.x, b.y - a.y);
    const lengthM = options.lengthM ?? Math.max(geometric, 1);
    assertPositive("link.lengthM", lengthM);
    const lanes = options.lanes ?? 1;
    if (!Number.isInteger(lanes) || lanes < 1) {
      throw new RangeError("link.lanes must be a positive integer");
    }
    const laneWidthM = options.laneWidthM ?? 3.5;
    const link = {
      id,
      from,
      to,
      roadClass: options.roadClass ?? "arterial",
      lengthM,
      lanes,
      laneWidthM,
      freeFlowKmh: options.freeFlowKmh ?? cls.freeFlowKmh,
      capacityVehH: options.capacityVehH ?? cls.capacityPerLane * lanes,
      jamDensityVehKm: options.jamDensityVehKm ?? cls.jamDensityPerLane * lanes,
      gradePct: options.gradePct ?? 0,
      speedLimitKmh: options.speedLimitKmh ?? options.freeFlowKmh ?? cls.freeFlowKmh,
      modes: new Set(options.modes ?? ["car", "bus", "truck"]),
      toll: options.toll ?? 0,
      name: options.name ?? String(id),
      storageVeh: 0,
      bearingDeg: bearingDeg(a, b),
    };
    link.storageVeh = Math.floor((link.jamDensityVehKm * lengthM) / 1000);
    assertPositive("link.capacityVehH", link.capacityVehH);
    assertPositive("link.freeFlowKmh", link.freeFlowKmh);
    this.links.set(id, link);
    this.outgoing.get(from).push(id);
    this.incoming.get(to).push(id);
    return link;
  }

  addTwoWay(idBase, a, b, options = {}) {
    const forward = this.addLink(`${idBase}_ab`, a, b, options);
    const backward = this.addLink(`${idBase}_ba`, b, a, options);
    return [forward, backward];
  }

  getLink(id) {
    const link = this.links.get(id);
    if (!link) throw new Error(`unknown link ${id}`);
    return link;
  }

  outLinks(nodeId) {
    this.getNode(nodeId);
    return this.outgoing.get(nodeId).map((id) => this.links.get(id));
  }

  inLinks(nodeId) {
    this.getNode(nodeId);
    return this.incoming.get(nodeId).map((id) => this.links.get(id));
  }

  degree(nodeId) {
    return this.outLinks(nodeId).length + this.inLinks(nodeId).length;
  }

  addTurn(fromLinkId, toLinkId, options = {}) {
    const from = this.getLink(fromLinkId);
    const to = this.getLink(toLinkId);
    if (from.to !== to.from) {
      throw new Error(`turn ${fromLinkId}->${toLinkId} is not connected`);
    }
    const key = `${fromLinkId}->${toLinkId}`;
    if (this.turnIndex.has(key)) throw new Error(`duplicate turn ${key}`);
    const turn = {
      fromLink: fromLinkId,
      toLink: toLinkId,
      node: from.to,
      movement: options.movement ?? classifyTurn(from.bearingDeg, to.bearingDeg),
      lanes: options.lanes ?? 1,
      radiusM: options.radiusM ?? defaultTurnRadius(options.movement),
      permitted: options.permitted ?? true,
      conflictLinks: options.conflictLinks ?? [],
      saturationVehH: options.saturationVehH ?? null,
    };
    this.turns.push(turn);
    this.turnIndex.set(key, turn);
    return turn;
  }

  generateAllTurns(options = {}) {
    let created = 0;
    for (const nodeId of this.nodes.keys()) {
      for (const incoming of this.inLinks(nodeId)) {
        for (const outgoing of this.outLinks(nodeId)) {
          if (incoming.id === outgoing.id) continue;
          const isUTurn = incoming.from === outgoing.to;
          if (isUTurn && !options.allowUTurns) continue;
          const key = `${incoming.id}->${outgoing.id}`;
          if (this.turnIndex.has(key)) continue;
          this.addTurn(incoming.id, outgoing.id);
          created += 1;
        }
      }
    }
    return created;
  }

  turnsAt(nodeId) {
    return this.turns.filter((t) => t.node === nodeId);
  }

  freeFlowTimeS(linkId) {
    const link = this.getLink(linkId);
    return link.lengthM / kmhToMs(link.freeFlowKmh);
  }

  bounds() {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of this.nodes.values()) {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x);
      maxY = Math.max(maxY, node.y);
    }
    if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    return { minX, minY, maxX, maxY };
  }

  totalLengthKm() {
    let total = 0;
    for (const link of this.links.values()) total += link.lengthM;
    return total / 1000;
  }

  laneKilometres() {
    let total = 0;
    for (const link of this.links.values()) total += link.lengthM * link.lanes;
    return total / 1000;
  }

  validate() {
    const problems = [];
    for (const link of this.links.values()) {
      if (!this.nodes.has(link.from)) problems.push(`link ${link.id}: missing from`);
      if (!this.nodes.has(link.to)) problems.push(`link ${link.id}: missing to`);
      if (link.capacityVehH <= 0) problems.push(`link ${link.id}: capacity <= 0`);
      if (link.storageVeh < link.lanes) {
        problems.push(`link ${link.id}: storage smaller than lane count`);
      }
      if (link.freeFlowKmh > 140) problems.push(`link ${link.id}: implausible speed`);
    }
    for (const node of this.nodes.values()) {
      if (this.degree(node.id) === 0) problems.push(`node ${node.id}: isolated`);
    }
    const components = this.weakComponents();
    if (components.length > 1) {
      problems.push(`network has ${components.length} weak components`);
    }
    return { ok: problems.length === 0, problems, components: components.length };
  }

  weakComponents() {
    const seen = new Set();
    const components = [];
    for (const start of this.nodes.keys()) {
      if (seen.has(start)) continue;
      const stack = [start];
      const component = [];
      seen.add(start);
      while (stack.length) {
        const id = stack.pop();
        component.push(id);
        const neighbours = [];
        for (const link of this.outLinks(id)) neighbours.push(link.to);
        for (const link of this.inLinks(id)) neighbours.push(link.from);
        for (const next of neighbours) {
          if (!seen.has(next)) {
            seen.add(next);
            stack.push(next);
          }
        }
      }
      components.push(component);
    }
    return components;
  }

  reachableFrom(startId) {
    const seen = new Set([startId]);
    const queue = [startId];
    while (queue.length) {
      const id = queue.shift();
      for (const link of this.outLinks(id)) {
        if (!seen.has(link.to)) {
          seen.add(link.to);
          queue.push(link.to);
        }
      }
    }
    return seen;
  }

  toJSON() {
    return {
      name: this.name,
      nodes: [...this.nodes.values()],
      links: [...this.links.values()].map((l) => ({ ...l, modes: [...l.modes] })),
      turns: this.turns,
    };
  }

  static fromJSON(data) {
    const net = new TrafficNetwork(data.name ?? "network");
    for (const node of data.nodes ?? []) {
      net.addNode(node.id, node.x, node.y, node);
    }
    for (const link of data.links ?? []) {
      net.addLink(link.id, link.from, link.to, link);
    }
    for (const turn of data.turns ?? []) {
      net.addTurn(turn.fromLink, turn.toLink, turn);
    }
    return net;
  }
}

export function bearingDeg(a, b) {
  const deg = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export function turnAngleDeg(inBearing, outBearing) {
  let diff = outBearing - inBearing;
  while (diff > 180) diff -= 360;
  while (diff <= -180) diff += 360;
  return diff;
}

export function classifyTurn(inBearing, outBearing) {
  const angle = turnAngleDeg(inBearing, outBearing);
  const abs = Math.abs(angle);
  if (abs >= 150) return "u-turn";
  if (abs <= 35) return "through";
  return angle > 0 ? "right" : "left";
}

export function defaultTurnRadius(movement) {
  if (movement === "left") return 18;
  if (movement === "right") return 12;
  if (movement === "u-turn") return 8;
  return 60;
}

export function turnSpeedKmh(radiusM, friction = 0.35, superelevation = 0) {
  assertPositive("radiusM", radiusM);
  const ms = Math.sqrt(9.81 * radiusM * (friction + superelevation));
  return ms * 3.6;
}

class MinHeap {
  constructor() {
    this.keys = [];
    this.values = [];
  }
  get size() {
    return this.keys.length;
  }
  push(key, value) {
    this.keys.push(key);
    this.values.push(value);
    let i = this.keys.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent] <= this.keys[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }
  pop() {
    const topKey = this.keys[0];
    const topValue = this.values[0];
    const lastKey = this.keys.pop();
    const lastValue = this.values.pop();
    if (this.keys.length) {
      this.keys[0] = lastKey;
      this.values[0] = lastValue;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.keys.length && this.keys[left] < this.keys[smallest]) {
          smallest = left;
        }
        if (right < this.keys.length && this.keys[right] < this.keys[smallest]) {
          smallest = right;
        }
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return { key: topKey, value: topValue };
  }
  swap(a, b) {
    [this.keys[a], this.keys[b]] = [this.keys[b], this.keys[a]];
    [this.values[a], this.values[b]] = [this.values[b], this.values[a]];
  }
}

// Dijkstra over links. costFn(link) returns generalised cost (seconds
// by default); bannedLinks/bannedNodes support Yen's algorithm.
export function shortestPaths(network, origin, costFn, options = {}) {
  const cost = costFn ?? ((link) => network.freeFlowTimeS(link.id));
  const bannedLinks = options.bannedLinks ?? new Set();
  const bannedNodes = options.bannedNodes ?? new Set();
  const dist = new Map();
  const prevLink = new Map();
  const prevNode = new Map();
  const heap = new MinHeap();
  dist.set(origin, 0);
  heap.push(0, origin);
  const settled = new Set();
  while (heap.size) {
    const { key, value: nodeId } = heap.pop();
    if (settled.has(nodeId)) continue;
    if (key > (dist.get(nodeId) ?? Infinity)) continue;
    settled.add(nodeId);
    for (const link of network.outLinks(nodeId)) {
      if (bannedLinks.has(link.id)) continue;
      if (bannedNodes.has(link.to)) continue;
      if (options.mode && !link.modes.has(options.mode)) continue;
      const c = cost(link);
      if (!(c >= 0) || !Number.isFinite(c)) {
        throw new RangeError(`link ${link.id} has invalid cost ${c}`);
      }
      const next = key + c;
      if (next < (dist.get(link.to) ?? Infinity)) {
        dist.set(link.to, next);
        prevLink.set(link.to, link.id);
        prevNode.set(link.to, nodeId);
        heap.push(next, link.to);
      }
    }
  }
  return { dist, prevLink, prevNode, origin };
}

export function reconstructPath(result, destination) {
  if (!result.dist.has(destination)) return null;
  const links = [];
  const nodes = [destination];
  let cursor = destination;
  while (cursor !== result.origin) {
    const linkId = result.prevLink.get(cursor);
    if (linkId === undefined) return null;
    links.unshift(linkId);
    cursor = result.prevNode.get(cursor);
    nodes.unshift(cursor);
  }
  return { links, nodes, cost: result.dist.get(destination) };
}

export function shortestPath(network, origin, destination, costFn, options = {}) {
  if (origin === destination) return { links: [], nodes: [origin], cost: 0 };
  const result = shortestPaths(network, origin, costFn, options);
  return reconstructPath(result, destination);
}

// A* with Euclidean heuristic scaled by the fastest link speed, which
// keeps the heuristic admissible for travel-time costs.
export function aStarPath(network, origin, destination, costFn) {
  const cost = costFn ?? ((link) => network.freeFlowTimeS(link.id));
  let maxSpeedMs = 1;
  for (const link of network.links.values()) {
    maxSpeedMs = Math.max(maxSpeedMs, kmhToMs(link.freeFlowKmh));
  }
  const goal = network.getNode(destination);
  const heuristic = (nodeId) => {
    const node = network.getNode(nodeId);
    return Math.hypot(node.x - goal.x, node.y - goal.y) / maxSpeedMs;
  };
  const gScore = new Map([[origin, 0]]);
  const prevLink = new Map();
  const prevNode = new Map();
  const heap = new MinHeap();
  heap.push(heuristic(origin), origin);
  const closed = new Set();
  let expanded = 0;
  while (heap.size) {
    const { value: nodeId } = heap.pop();
    if (closed.has(nodeId)) continue;
    closed.add(nodeId);
    expanded += 1;
    if (nodeId === destination) break;
    for (const link of network.outLinks(nodeId)) {
      const tentative = gScore.get(nodeId) + cost(link);
      if (tentative < (gScore.get(link.to) ?? Infinity)) {
        gScore.set(link.to, tentative);
        prevLink.set(link.to, link.id);
        prevNode.set(link.to, nodeId);
        heap.push(tentative + heuristic(link.to), link.to);
      }
    }
  }
  if (!gScore.has(destination)) return null;
  const path = reconstructPath(
    { dist: gScore, prevLink, prevNode, origin },
    destination,
  );
  return { ...path, expanded };
}

// Yen's K shortest loopless paths (link-based variant).
export function kShortestPaths(network, origin, destination, k, costFn) {
  const first = shortestPath(network, origin, destination, costFn);
  if (!first) return [];
  const accepted = [first];
  const candidates = [];
  const seenSignatures = new Set([first.links.join("|")]);
  for (let rank = 1; rank < k; rank++) {
    const previous = accepted[rank - 1];
    for (let spurIndex = 0; spurIndex < previous.nodes.length - 1; spurIndex++) {
      const spurNode = previous.nodes[spurIndex];
      const rootLinks = previous.links.slice(0, spurIndex);
      const bannedLinks = new Set();
      for (const path of accepted) {
        const sharesRoot =
          path.links.slice(0, spurIndex).join("|") === rootLinks.join("|");
        if (sharesRoot && path.links.length > spurIndex) {
          bannedLinks.add(path.links[spurIndex]);
        }
      }
      const bannedNodes = new Set(previous.nodes.slice(0, spurIndex));
      const spur = shortestPath(network, spurNode, destination, costFn, {
        bannedLinks,
        bannedNodes,
      });
      if (!spur) continue;
      const links = [...rootLinks, ...spur.links];
      const signature = links.join("|");
      if (seenSignatures.has(signature)) continue;
      seenSignatures.add(signature);
      let cost = 0;
      const costOf = costFn ?? ((link) => network.freeFlowTimeS(link.id));
      for (const id of links) cost += costOf(network.getLink(id));
      const nodes = [origin];
      for (const id of links) nodes.push(network.getLink(id).to);
      candidates.push({ links, nodes, cost });
    }
    if (!candidates.length) break;
    candidates.sort((a, b) => a.cost - b.cost);
    accepted.push(candidates.shift());
  }
  return accepted;
}

export function pathLengthM(network, path) {
  let total = 0;
  for (const id of path.links) total += network.getLink(id).lengthM;
  return total;
}

export function pathFreeFlowTimeS(network, path) {
  let total = 0;
  for (const id of path.links) total += network.freeFlowTimeS(id);
  return total;
}

export function gridNetwork(cols, rows, spacingM = 200, options = {}) {
  const net = new TrafficNetwork(options.name ?? `grid-${cols}x${rows}`);
  const id = (c, r) => `n_${c}_${r}`;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      net.addNode(id(c, r), c * spacingM, r * spacingM, {
        signalized: options.signalized ?? true,
      });
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols) {
        net.addTwoWay(`h_${c}_${r}`, id(c, r), id(c + 1, r), options.link ?? {});
      }
      if (r + 1 < rows) {
        net.addTwoWay(`v_${c}_${r}`, id(c, r), id(c, r + 1), options.link ?? {});
      }
    }
  }
  return net;
}

export function corridorNetwork(junctions, spacingM = 300, options = {}) {
  const net = new TrafficNetwork(options.name ?? "corridor");
  for (let i = 0; i < junctions; i++) {
    net.addNode(`j${i}`, i * spacingM, 0, { signalized: true });
    net.addNode(`n${i}`, i * spacingM, spacingM, {});
    net.addNode(`s${i}`, i * spacingM, -spacingM, {});
  }
  for (let i = 0; i < junctions; i++) {
    net.addTwoWay(`side_n${i}`, `j${i}`, `n${i}`, options.sideLink ?? { lanes: 1 });
    net.addTwoWay(`side_s${i}`, `j${i}`, `s${i}`, options.sideLink ?? { lanes: 1 });
    if (i + 1 < junctions) {
      net.addTwoWay(`main${i}`, `j${i}`, `j${i + 1}`, options.mainLink ?? { lanes: 2 });
    }
  }
  return net;
}

export function linkMidpoint(network, linkId) {
  const link = network.getLink(linkId);
  const a = network.getNode(link.from);
  const b = network.getNode(link.to);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function pointAlongLink(network, linkId, fraction) {
  const link = network.getLink(linkId);
  const a = network.getNode(link.from);
  const b = network.getNode(link.to);
  const t = clamp(fraction, 0, 1);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function nearestNode(network, x, y) {
  let best = null;
  let bestDist = Infinity;
  for (const node of network.nodes.values()) {
    const d = Math.hypot(node.x - x, node.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = node;
    }
  }
  return { node: best, distanceM: bestDist };
}
