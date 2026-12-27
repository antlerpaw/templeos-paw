import {
  ConstraintError,
  DuplicateError,
  NotFoundError,
  ValidationError,
} from "./errors.mjs";
import {
  cloneProperties,
  cloneValue,
  deepEqual,
  normalizeLabels,
  normalizeRelType,
  validateProperties,
  validatePropertyValue,
} from "./values.mjs";
export function publicNode(node) {
  if (!node) {
    return null;
  }
  return {
    id: node.id,
    labels: [...node.labels],
    props: cloneProperties(node.props),
  };
}
export function publicEdge(edge) {
  if (!edge) {
    return null;
  }
  return {
    id: edge.id,
    from: edge.from,
    to: edge.to,
    type: edge.type,
    props: cloneProperties(edge.props),
  };
}
export class PropertyGraph {
  constructor(options = {}) {
    this.nodes = new Map();
    this.edges = new Map();
    this.outAdj = new Map();
    this.inAdj = new Map();
    this.labelIndex = new Map();
    this.typeIndex = new Map();
    this.nextNodeId = options.nextNodeId ?? 1;
    this.nextEdgeId = options.nextEdgeId ?? 1;
    this.version = 0;
    this.createdAt = Date.now();
    this.listeners = new Set();
  }
  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(event) {
    this.version += 1;
    for (const listener of this.listeners) {
      listener({ ...event, version: this.version });
    }
  }
  allocateNodeId(explicit) {
    if (explicit !== undefined && explicit !== null) {
      const id = String(explicit);
      if (this.nodes.has(id)) {
        throw new DuplicateError("node", id);
      }
      return id;
    }
    let id = `n${this.nextNodeId}`;
    while (this.nodes.has(id)) {
      this.nextNodeId += 1;
      id = `n${this.nextNodeId}`;
    }
    this.nextNodeId += 1;
    return id;
  }
  allocateEdgeId(explicit) {
    if (explicit !== undefined && explicit !== null) {
      const id = String(explicit);
      if (this.edges.has(id)) {
        throw new DuplicateError("edge", id);
      }
      return id;
    }
    let id = `e${this.nextEdgeId}`;
    while (this.edges.has(id)) {
      this.nextEdgeId += 1;
      id = `e${this.nextEdgeId}`;
    }
    this.nextEdgeId += 1;
    return id;
  }
  createNode(labels = [], props = {}, explicitId = null) {
    const normalized = normalizeLabels(labels);
    validateProperties(props);
    const id = this.allocateNodeId(explicitId);
    const node = {
      id,
      labels: new Set(normalized),
      props: cloneProperties(props),
    };
    this.nodes.set(id, node);
    this.outAdj.set(id, new Set());
    this.inAdj.set(id, new Set());
    for (const label of normalized) {
      this.indexLabel(label, id);
    }
    this.emit({ kind: "node-created", node: publicNode(node) });
    return publicNode(node);
  }
  indexLabel(label, id) {
    let bucket = this.labelIndex.get(label);
    if (!bucket) {
      bucket = new Set();
      this.labelIndex.set(label, bucket);
    }
    bucket.add(id);
  }
  unindexLabel(label, id) {
    const bucket = this.labelIndex.get(label);
    if (!bucket) {
      return;
    }
    bucket.delete(id);
    if (bucket.size === 0) {
      this.labelIndex.delete(label);
    }
  }
  indexType(type, id) {
    let bucket = this.typeIndex.get(type);
    if (!bucket) {
      bucket = new Set();
      this.typeIndex.set(type, bucket);
    }
    bucket.add(id);
  }
  unindexType(type, id) {
    const bucket = this.typeIndex.get(type);
    if (!bucket) {
      return;
    }
    bucket.delete(id);
    if (bucket.size === 0) {
      this.typeIndex.delete(type);
    }
  }
  hasNode(id) {
    return this.nodes.has(String(id));
  }
  rawNode(id) {
    return this.nodes.get(String(id)) ?? null;
  }
  getNode(id) {
    const node = this.rawNode(id);
    if (!node) {
      throw new NotFoundError("node", id);
    }
    return publicNode(node);
  }
  findNode(id) {
    return publicNode(this.rawNode(id));
  }
  requireNode(id) {
    const node = this.rawNode(id);
    if (!node) {
      throw new NotFoundError("node", id);
    }
    return node;
  }
  nodeCount() {
    return this.nodes.size;
  }
  edgeCount() {
    return this.edges.size;
  }
  allNodeIds() {
    return [...this.nodes.keys()];
  }
  allEdgeIds() {
    return [...this.edges.keys()];
  }
  allNodes() {
    return [...this.nodes.values()].map((node) => publicNode(node));
  }
  allEdges() {
    return [...this.edges.values()].map((edge) => publicEdge(edge));
  }
  nodesByLabel(label) {
    const bucket = this.labelIndex.get(label);
    if (!bucket) {
      return [];
    }
    return [...bucket].map((id) => publicNode(this.nodes.get(id)));
  }
  nodeIdsByLabel(label) {
    const bucket = this.labelIndex.get(label);
    return bucket ? [...bucket] : [];
  }
  labels() {
    return [...this.labelIndex.keys()].sort();
  }
  relTypes() {
    return [...this.typeIndex.keys()].sort();
  }
  edgesByType(type) {
    const bucket = this.typeIndex.get(type);
    if (!bucket) {
      return [];
    }
    return [...bucket].map((id) => publicEdge(this.edges.get(id)));
  }
  addLabels(id, labels) {
    const node = this.requireNode(id);
    const normalized = normalizeLabels(labels);
    const added = [];
    for (const label of normalized) {
      if (!node.labels.has(label)) {
        node.labels.add(label);
        this.indexLabel(label, node.id);
        added.push(label);
      }
    }
    if (added.length > 0) {
      this.emit({ kind: "node-labels-added", id: node.id, labels: added });
    }
    return publicNode(node);
  }
  removeLabels(id, labels) {
    const node = this.requireNode(id);
    const normalized = normalizeLabels(labels);
    const removed = [];
    for (const label of normalized) {
      if (node.labels.delete(label)) {
        this.unindexLabel(label, node.id);
        removed.push(label);
      }
    }
    if (removed.length > 0) {
      this.emit({ kind: "node-labels-removed", id: node.id, labels: removed });
    }
    return publicNode(node);
  }
  hasLabel(id, label) {
    const node = this.rawNode(id);
    return node !== null && node.labels.has(label);
  }
  setNodeProperty(id, key, value) {
    const node = this.requireNode(id);
    if (typeof key !== "string" || key.length === 0) {
      throw new ValidationError("property key must be non-empty");
    }
    const before = cloneValue(node.props[key]);
    if (value === null || value === undefined) {
      delete node.props[key];
    } else {
      validatePropertyValue(key, value);
      node.props[key] = cloneValue(value);
    }
    this.emit({
      kind: "node-property-set",
      id: node.id,
      key,
      before,
      after: cloneValue(node.props[key]),
    });
    return publicNode(node);
  }
  setNodeProperties(id, props, mode = "merge") {
    const node = this.requireNode(id);
    validateProperties(props);
    if (mode === "replace") {
      node.props = cloneProperties(props);
    } else if (mode === "merge") {
      for (const [key, value] of Object.entries(props)) {
        if (value === null) {
          delete node.props[key];
        } else {
          node.props[key] = cloneValue(value);
        }
      }
    } else {
      throw new ValidationError(`unknown property mode: ${mode}`);
    }
    this.emit({ kind: "node-properties-set", id: node.id, mode });
    return publicNode(node);
  }
  removeNodeProperty(id, key) {
    const node = this.requireNode(id);
    const existed = Object.hasOwn(node.props, key);
    delete node.props[key];
    if (existed) {
      this.emit({ kind: "node-property-removed", id: node.id, key });
    }
    return publicNode(node);
  }
  getNodeProperty(id, key, fallback = null) {
    const node = this.rawNode(id);
    if (!node || !Object.hasOwn(node.props, key)) {
      return fallback;
    }
    return cloneValue(node.props[key]);
  }
  createEdge(from, to, type, props = {}, explicitId = null) {
    const fromNode = this.requireNode(from);
    const toNode = this.requireNode(to);
    const normalizedType = normalizeRelType(type);
    validateProperties(props);
    const id = this.allocateEdgeId(explicitId);
    const edge = {
      id,
      from: fromNode.id,
      to: toNode.id,
      type: normalizedType,
      props: cloneProperties(props),
    };
    this.edges.set(id, edge);
    this.outAdj.get(fromNode.id).add(id);
    this.inAdj.get(toNode.id).add(id);
    this.indexType(normalizedType, id);
    this.emit({ kind: "edge-created", edge: publicEdge(edge) });
    return publicEdge(edge);
  }
  hasEdge(id) {
    return this.edges.has(String(id));
  }
  rawEdge(id) {
    return this.edges.get(String(id)) ?? null;
  }
  getEdge(id) {
    const edge = this.rawEdge(id);
    if (!edge) {
      throw new NotFoundError("edge", id);
    }
    return publicEdge(edge);
  }
  findEdge(id) {
    return publicEdge(this.rawEdge(id));
  }
  requireEdge(id) {
    const edge = this.rawEdge(id);
    if (!edge) {
      throw new NotFoundError("edge", id);
    }
    return edge;
  }
  setEdgeProperty(id, key, value) {
    const edge = this.requireEdge(id);
    if (typeof key !== "string" || key.length === 0) {
      throw new ValidationError("property key must be non-empty");
    }
    const before = cloneValue(edge.props[key]);
    if (value === null || value === undefined) {
      delete edge.props[key];
    } else {
      validatePropertyValue(key, value);
      edge.props[key] = cloneValue(value);
    }
    this.emit({
      kind: "edge-property-set",
      id: edge.id,
      key,
      before,
      after: cloneValue(edge.props[key]),
    });
    return publicEdge(edge);
  }
  setEdgeProperties(id, props, mode = "merge") {
    const edge = this.requireEdge(id);
    validateProperties(props);
    if (mode === "replace") {
      edge.props = cloneProperties(props);
    } else if (mode === "merge") {
      for (const [key, value] of Object.entries(props)) {
        if (value === null) {
          delete edge.props[key];
        } else {
          edge.props[key] = cloneValue(value);
        }
      }
    } else {
      throw new ValidationError(`unknown property mode: ${mode}`);
    }
    this.emit({ kind: "edge-properties-set", id: edge.id, mode });
    return publicEdge(edge);
  }
  removeEdgeProperty(id, key) {
    const edge = this.requireEdge(id);
    const existed = Object.hasOwn(edge.props, key);
    delete edge.props[key];
    if (existed) {
      this.emit({ kind: "edge-property-removed", id: edge.id, key });
    }
    return publicEdge(edge);
  }
  deleteEdge(id) {
    const edge = this.requireEdge(id);
    this.outAdj.get(edge.from)?.delete(edge.id);
    this.inAdj.get(edge.to)?.delete(edge.id);
    this.unindexType(edge.type, edge.id);
    this.edges.delete(edge.id);
    this.emit({ kind: "edge-deleted", edge: publicEdge(edge) });
    return publicEdge(edge);
  }
  deleteNode(id, options = {}) {
    const node = this.requireNode(id);
    const detach = options.detach ?? false;
    const incident = this.incidentEdgeIds(node.id);
    if (incident.length > 0 && !detach) {
      throw new ConstraintError(
        `node ${node.id} has ${incident.length} relationships; use detach`,
        { id: node.id, degree: incident.length },
      );
    }
    for (const edgeId of incident) {
      this.deleteEdge(edgeId);
    }
    for (const label of node.labels) {
      this.unindexLabel(label, node.id);
    }
    this.nodes.delete(node.id);
    this.outAdj.delete(node.id);
    this.inAdj.delete(node.id);
    this.emit({ kind: "node-deleted", node: publicNode(node) });
    return publicNode(node);
  }
  outEdgeIds(id, types = null) {
    const bucket = this.outAdj.get(String(id));
    if (!bucket) {
      return [];
    }
    const ids = [...bucket];
    if (!types || types.length === 0) {
      return ids;
    }
    const wanted = new Set(types);
    return ids.filter((edgeId) => wanted.has(this.edges.get(edgeId).type));
  }
  inEdgeIds(id, types = null) {
    const bucket = this.inAdj.get(String(id));
    if (!bucket) {
      return [];
    }
    const ids = [...bucket];
    if (!types || types.length === 0) {
      return ids;
    }
    const wanted = new Set(types);
    return ids.filter((edgeId) => wanted.has(this.edges.get(edgeId).type));
  }
  incidentEdgeIds(id) {
    const merged = new Set([
      ...this.outEdgeIds(id),
      ...this.inEdgeIds(id),
    ]);
    return [...merged];
  }
  outEdges(id, types = null) {
    return this.outEdgeIds(id, types).map((edgeId) => publicEdge(this.edges.get(edgeId)));
  }
  inEdges(id, types = null) {
    return this.inEdgeIds(id, types).map((edgeId) => publicEdge(this.edges.get(edgeId)));
  }
  incidentEdges(id) {
    return this.incidentEdgeIds(id).map((edgeId) => publicEdge(this.edges.get(edgeId)));
  }
  outNeighbors(id, types = null) {
    return this.outEdges(id, types).map((edge) => publicNode(this.nodes.get(edge.to)));
  }
  inNeighbors(id, types = null) {
    return this.inEdges(id, types).map((edge) => publicNode(this.nodes.get(edge.from)));
  }
  neighbors(id, direction = "both", types = null) {
    if (direction === "out") {
      return this.outNeighbors(id, types);
    }
    if (direction === "in") {
      return this.inNeighbors(id, types);
    }
    if (direction === "both") {
      const seen = new Map();
      for (const node of this.outNeighbors(id, types)) {
        seen.set(node.id, node);
      }
      for (const node of this.inNeighbors(id, types)) {
        seen.set(node.id, node);
      }
      return [...seen.values()];
    }
    throw new ValidationError(`unknown direction: ${direction}`);
  }
  neighborIds(id, direction = "both", types = null) {
    return this.neighbors(id, direction, types).map((node) => node.id);
  }
  outDegree(id, types = null) {
    return this.outEdgeIds(id, types).length;
  }
  inDegree(id, types = null) {
    return this.inEdgeIds(id, types).length;
  }
  degree(id, types = null) {
    return this.outDegree(id, types) + this.inDegree(id, types);
  }
  edgesBetween(from, to, types = null) {
    const wanted = types && types.length > 0 ? new Set(types) : null;
    return this.outEdges(from).filter((edge) => {
      if (edge.to !== String(to)) {
        return false;
      }
      return wanted === null || wanted.has(edge.type);
    });
  }
  hasEdgeBetween(from, to, types = null) {
    return this.edgesBetween(from, to, types).length > 0;
  }
  findNodes(predicate) {
    const out = [];
    for (const node of this.nodes.values()) {
      const pub = publicNode(node);
      if (predicate(pub)) {
        out.push(pub);
      }
    }
    return out;
  }
  findEdges(predicate) {
    const out = [];
    for (const edge of this.edges.values()) {
      const pub = publicEdge(edge);
      if (predicate(pub)) {
        out.push(pub);
      }
    }
    return out;
  }
  findNodesByProperty(key, value, label = null) {
    const pool = label ? this.nodesByLabel(label) : this.allNodes();
    return pool.filter((node) => deepEqual(node.props[key], value));
  }
  mergeNode(labels, matchProps, createProps = {}, matchPropsUpdate = {}) {
    validateProperties(matchProps);
    const normalized = normalizeLabels(labels);
    const candidates = normalized.length > 0
      ? this.nodesByLabel(normalized[0])
      : this.allNodes();
    for (const candidate of candidates) {
      const labelsOk = normalized.every((label) => candidate.labels.includes(label));
      const propsOk = Object.entries(matchProps).every(([key, value]) =>
        deepEqual(candidate.props[key], value),
      );
      if (labelsOk && propsOk) {
        if (Object.keys(matchPropsUpdate).length > 0) {
          return { node: this.setNodeProperties(candidate.id, matchPropsUpdate), created: false };
        }
        return { node: candidate, created: false };
      }
    }
    const node = this.createNode(normalized, { ...matchProps, ...createProps });
    return { node, created: true };
  }
  mergeEdge(from, to, type, matchProps = {}, createProps = {}) {
    const existing = this.edgesBetween(from, to, [type]);
    for (const edge of existing) {
      const propsOk = Object.entries(matchProps).every(([key, value]) =>
        deepEqual(edge.props[key], value),
      );
      if (propsOk) {
        return { edge, created: false };
      }
    }
    const edge = this.createEdge(from, to, type, { ...matchProps, ...createProps });
    return { edge, created: true };
  }
  clear() {
    const nodeCount = this.nodes.size;
    const edgeCount = this.edges.size;
    this.nodes.clear();
    this.edges.clear();
    this.outAdj.clear();
    this.inAdj.clear();
    this.labelIndex.clear();
    this.typeIndex.clear();
    this.emit({ kind: "cleared", nodeCount, edgeCount });
    return { nodeCount, edgeCount };
  }
  clone() {
    const copy = new PropertyGraph({
      nextNodeId: this.nextNodeId,
      nextEdgeId: this.nextEdgeId,
    });
    for (const node of this.nodes.values()) {
      copy.createNode([...node.labels], cloneProperties(node.props), node.id);
    }
    for (const edge of this.edges.values()) {
      copy.createEdge(edge.from, edge.to, edge.type, cloneProperties(edge.props), edge.id);
    }
    copy.version = this.version;
    return copy;
  }
  replaceWith(other) {
    const snapshot = other.toJSON();
    this.clear();
    this.loadJSON(snapshot);
    return this;
  }
  toJSON() {
    return {
      format: "db14-property-graph",
      version: 2,
      graphVersion: this.version,
      nextNodeId: this.nextNodeId,
      nextEdgeId: this.nextEdgeId,
      nodes: this.allNodes(),
      edges: this.allEdges(),
    };
  }
  loadJSON(data) {
    if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
      throw new ValidationError("invalid graph JSON payload");
    }
    for (const node of data.nodes) {
      this.createNode(node.labels ?? [], node.props ?? {}, node.id);
    }
    for (const edge of data.edges) {
      this.createEdge(edge.from, edge.to, edge.type, edge.props ?? {}, edge.id);
    }
    if (Number.isInteger(data.nextNodeId)) {
      this.nextNodeId = Math.max(this.nextNodeId, data.nextNodeId);
    }
    if (Number.isInteger(data.nextEdgeId)) {
      this.nextEdgeId = Math.max(this.nextEdgeId, data.nextEdgeId);
    }
    return this;
  }
  static fromJSON(data) {
    const graph = new PropertyGraph();
    graph.loadJSON(data);
    return graph;
  }
  validate() {
    const problems = [];
    for (const node of this.nodes.values()) {
      if (!this.outAdj.has(node.id)) {
        problems.push(`missing out adjacency for ${node.id}`);
      }
      if (!this.inAdj.has(node.id)) {
        problems.push(`missing in adjacency for ${node.id}`);
      }
      for (const label of node.labels) {
        if (!this.labelIndex.get(label)?.has(node.id)) {
          problems.push(`label index missing ${label} -> ${node.id}`);
        }
      }
    }
    for (const edge of this.edges.values()) {
      if (!this.nodes.has(edge.from)) {
        problems.push(`edge ${edge.id} has missing source ${edge.from}`);
      }
      if (!this.nodes.has(edge.to)) {
        problems.push(`edge ${edge.id} has missing target ${edge.to}`);
      }
      if (!this.outAdj.get(edge.from)?.has(edge.id)) {
        problems.push(`out adjacency missing ${edge.id}`);
      }
      if (!this.inAdj.get(edge.to)?.has(edge.id)) {
        problems.push(`in adjacency missing ${edge.id}`);
      }
      if (!this.typeIndex.get(edge.type)?.has(edge.id)) {
        problems.push(`type index missing ${edge.type} -> ${edge.id}`);
      }
    }
    return { ok: problems.length === 0, problems };
  }
  stats() {
    const labelCounts = {};
    for (const [label, bucket] of this.labelIndex) {
      labelCounts[label] = bucket.size;
    }
    const typeCounts = {};
    for (const [type, bucket] of this.typeIndex) {
      typeCounts[type] = bucket.size;
    }
    let totalDegree = 0;
    let maxDegree = 0;
    let isolated = 0;
    let selfLoops = 0;
    for (const edge of this.edges.values()) {
      if (edge.from === edge.to) {
        selfLoops += 1;
      }
    }
    for (const id of this.nodes.keys()) {
      const deg = this.degree(id);
      totalDegree += deg;
      maxDegree = Math.max(maxDegree, deg);
      if (deg === 0) {
        isolated += 1;
      }
    }
    const n = this.nodes.size;
    return {
      nodeCount: n,
      edgeCount: this.edges.size,
      labelCounts,
      typeCounts,
      avgDegree: n === 0 ? 0 : totalDegree / n,
      maxDegree,
      isolatedNodes: isolated,
      selfLoops,
      density: n < 2 ? 0 : this.edges.size / (n * (n - 1)),
      version: this.version,
    };
  }
  degreeDistribution() {
    const dist = new Map();
    for (const id of this.nodes.keys()) {
      const deg = this.degree(id);
      dist.set(deg, (dist.get(deg) ?? 0) + 1);
    }
    return [...dist.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([degree, count]) => ({ degree, count }));
  }
  subgraph(nodeIds) {
    const keep = new Set(nodeIds.map(String));
    const sub = new PropertyGraph();
    for (const id of keep) {
      const node = this.rawNode(id);
      if (node) {
        sub.createNode([...node.labels], cloneProperties(node.props), node.id);
      }
    }
    for (const edge of this.edges.values()) {
      if (keep.has(edge.from) && keep.has(edge.to)) {
        sub.createEdge(edge.from, edge.to, edge.type, cloneProperties(edge.props), edge.id);
      }
    }
    return sub;
  }
  inducedByLabel(label) {
    return this.subgraph(this.nodeIdsByLabel(label));
  }
  reverse() {
    const reversed = new PropertyGraph();
    for (const node of this.nodes.values()) {
      reversed.createNode([...node.labels], cloneProperties(node.props), node.id);
    }
    for (const edge of this.edges.values()) {
      reversed.createEdge(edge.to, edge.from, edge.type, cloneProperties(edge.props), edge.id);
    }
    return reversed;
  }
}
