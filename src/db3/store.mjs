import { ConstraintManager } from "./constraints.mjs";
import { DuplicateError, NotFoundError, ValidationError } from "./errors.mjs";
import { IndexManager } from "./indexes.mjs";
import { deepClone, normalizeLabels, validateProps } from "./util.mjs";
export function nodeView(node) {
  if (!node) {
    return null;
  }
  return {
    id: node.id,
    labels: [...node.labels],
    props: deepClone(node.props),
    _kind: "node",
  };
}
export function edgeView(edge) {
  if (!edge) {
    return null;
  }
  return {
    id: edge.id,
    type: edge.type,
    from: edge.from,
    to: edge.to,
    props: deepClone(edge.props),
    _kind: "edge",
  };
}
export class GraphStore {
  constructor(options = {}) {
    this.nodes = new Map();
    this.edges = new Map();
    this.outAdj = new Map();
    this.inAdj = new Map();
    this.indexes = new IndexManager();
    this.constraints = new ConstraintManager();
    this.nextNodeSeq = 1;
    this.nextEdgeSeq = 1;
    this.listeners = new Set();
    this.suppressEvents = false;
    this.name = options.name || "db3";
    this.createdAt = options.createdAt || null;
  }
  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(op, payload) {
    if (this.suppressEvents) {
      return;
    }
    const event = { op, payload: deepClone(payload) };
    for (const listener of this.listeners) {
      listener(event);
    }
  }
  allocateNodeId() {
    let id = `n${this.nextNodeSeq++}`;
    while (this.nodes.has(id)) {
      id = `n${this.nextNodeSeq++}`;
    }
    return id;
  }
  allocateEdgeId() {
    let id = `e${this.nextEdgeSeq++}`;
    while (this.edges.has(id)) {
      id = `e${this.nextEdgeSeq++}`;
    }
    return id;
  }
  addNode(input = {}) {
    const labels = normalizeLabels(input.labels ?? input.label ?? []);
    const props = validateProps(input.props || {});
    const id = input.id !== undefined && input.id !== null ? String(input.id) : this.allocateNodeId();
    if (id.length === 0) {
      throw new ValidationError("node id must be non-empty");
    }
    if (this.nodes.has(id)) {
      throw new DuplicateError("node", id);
    }
    const node = { id, labels: new Set(labels), props };
    this.constraints.checkNode(node, this.nodes.values());
    this.nodes.set(id, node);
    this.outAdj.set(id, new Set());
    this.inAdj.set(id, new Set());
    this.indexes.indexNode(node);
    this.emit("addNode", { id, labels, props });
    return nodeView(node);
  }
  getNodeRaw(id) {
    return this.nodes.get(String(id)) || null;
  }
  getNode(id) {
    const node = this.getNodeRaw(id);
    return node ? nodeView(node) : null;
  }
  requireNode(id) {
    const node = this.getNodeRaw(id);
    if (!node) {
      throw new NotFoundError("node", id);
    }
    return node;
  }
  hasNode(id) {
    return this.nodes.has(String(id));
  }
  updateNode(id, patch = {}) {
    const node = this.requireNode(id);
    const before = { id: node.id, labels: new Set(node.labels), props: deepClone(node.props) };
    const nextProps = patch.replaceProps ? validateProps(patch.props || {}) : { ...node.props, ...validateProps(patch.props || {}) };
    if (patch.removeProps) {
      for (const key of patch.removeProps) {
        delete nextProps[key];
      }
    }
    const nextLabels = new Set(node.labels);
    if (patch.labels !== undefined) {
      nextLabels.clear();
      for (const label of normalizeLabels(patch.labels)) {
        nextLabels.add(label);
      }
    }
    for (const label of normalizeLabels(patch.addLabels || [])) {
      nextLabels.add(label);
    }
    for (const label of normalizeLabels(patch.removeLabels || [])) {
      nextLabels.delete(label);
    }
    const candidate = { id: node.id, labels: nextLabels, props: nextProps };
    this.constraints.checkNode(candidate, this.nodes.values(), node.id);
    this.indexes.unindexNode(before);
    node.labels = nextLabels;
    node.props = nextProps;
    this.indexes.indexNode(node);
    this.emit("updateNode", {
      id: node.id,
      labels: [...node.labels],
      props: node.props,
    });
    return nodeView(node);
  }
  setNodeProp(id, key, value) {
    if (value === null || value === undefined) {
      return this.updateNode(id, { removeProps: [key] });
    }
    return this.updateNode(id, { props: { [key]: value } });
  }
  addLabels(id, labels) {
    return this.updateNode(id, { addLabels: labels });
  }
  removeLabels(id, labels) {
    return this.updateNode(id, { removeLabels: labels });
  }
  deleteNode(id, options = {}) {
    const node = this.requireNode(id);
    const incident = [...this.outAdj.get(node.id), ...this.inAdj.get(node.id)];
    const uniqueIncident = [...new Set(incident)];
    if (uniqueIncident.length > 0 && !options.detach) {
      throw new ValidationError(`node ${node.id} has ${uniqueIncident.length} incident edges; use detach`, {
        id: node.id,
        edges: uniqueIncident,
      });
    }
    for (const edgeId of uniqueIncident) {
      this.deleteEdge(edgeId);
    }
    this.indexes.unindexNode(node);
    this.nodes.delete(node.id);
    this.outAdj.delete(node.id);
    this.inAdj.delete(node.id);
    this.emit("deleteNode", { id: node.id });
    return true;
  }
  addEdge(input = {}) {
    const type = input.type;
    if (typeof type !== "string" || type.length === 0) {
      throw new ValidationError("edge type must be a non-empty string");
    }
    const from = String(input.from);
    const to = String(input.to);
    this.requireNode(from);
    this.requireNode(to);
    const props = validateProps(input.props || {});
    const id = input.id !== undefined && input.id !== null ? String(input.id) : this.allocateEdgeId();
    if (this.edges.has(id)) {
      throw new DuplicateError("edge", id);
    }
    const edge = { id, type, from, to, props };
    this.constraints.checkEdge(edge, this.edges.values());
    this.edges.set(id, edge);
    this.outAdj.get(from).add(id);
    this.inAdj.get(to).add(id);
    this.indexes.indexEdge(edge);
    this.emit("addEdge", { id, type, from, to, props });
    return edgeView(edge);
  }
  getEdgeRaw(id) {
    return this.edges.get(String(id)) || null;
  }
  getEdge(id) {
    const edge = this.getEdgeRaw(id);
    return edge ? edgeView(edge) : null;
  }
  requireEdge(id) {
    const edge = this.getEdgeRaw(id);
    if (!edge) {
      throw new NotFoundError("edge", id);
    }
    return edge;
  }
  hasEdge(id) {
    return this.edges.has(String(id));
  }
  updateEdge(id, patch = {}) {
    const edge = this.requireEdge(id);
    const nextProps = patch.replaceProps ? validateProps(patch.props || {}) : { ...edge.props, ...validateProps(patch.props || {}) };
    if (patch.removeProps) {
      for (const key of patch.removeProps) {
        delete nextProps[key];
      }
    }
    const candidate = { ...edge, props: nextProps };
    this.constraints.checkEdge(candidate, this.edges.values(), edge.id);
    edge.props = nextProps;
    this.emit("updateEdge", { id: edge.id, props: edge.props });
    return edgeView(edge);
  }
  setEdgeProp(id, key, value) {
    if (value === null || value === undefined) {
      return this.updateEdge(id, { removeProps: [key] });
    }
    return this.updateEdge(id, { props: { [key]: value } });
  }
  deleteEdge(id) {
    const edge = this.requireEdge(id);
    this.indexes.unindexEdge(edge);
    this.edges.delete(edge.id);
    const out = this.outAdj.get(edge.from);
    if (out) {
      out.delete(edge.id);
    }
    const incoming = this.inAdj.get(edge.to);
    if (incoming) {
      incoming.delete(edge.id);
    }
    this.emit("deleteEdge", { id: edge.id });
    return true;
  }
  allNodes() {
    return [...this.nodes.values()].map((node) => nodeView(node));
  }
  allEdges() {
    return [...this.edges.values()].map((edge) => edgeView(edge));
  }
  nodeIds() {
    return [...this.nodes.keys()];
  }
  edgeIds() {
    return [...this.edges.keys()];
  }
  get nodeCount() {
    return this.nodes.size;
  }
  get edgeCount() {
    return this.edges.size;
  }
  nodesByLabel(label) {
    return this.indexes.nodesByLabel(label).map((id) => this.getNode(id)).filter(Boolean);
  }
  edgesByType(type) {
    return this.indexes.edgesByType(type).map((id) => this.getEdge(id)).filter(Boolean);
  }
  labels() {
    return [...this.indexes.labelIndex.keys()].sort();
  }
  edgeTypes() {
    return [...this.indexes.edgeTypeIndex.keys()].sort();
  }
  outEdges(id, options = {}) {
    this.requireNode(id);
    const out = [];
    for (const edgeId of this.outAdj.get(String(id))) {
      const edge = this.edges.get(edgeId);
      if (options.types && !options.types.includes(edge.type)) {
        continue;
      }
      out.push(edgeView(edge));
    }
    return out;
  }
  inEdges(id, options = {}) {
    this.requireNode(id);
    const out = [];
    for (const edgeId of this.inAdj.get(String(id))) {
      const edge = this.edges.get(edgeId);
      if (options.types && !options.types.includes(edge.type)) {
        continue;
      }
      out.push(edgeView(edge));
    }
    return out;
  }
  incidentEdges(id, options = {}) {
    const seen = new Set();
    const out = [];
    for (const edge of [...this.outEdges(id, options), ...this.inEdges(id, options)]) {
      if (!seen.has(edge.id)) {
        seen.add(edge.id);
        out.push(edge);
      }
    }
    return out;
  }
  neighbors(id, options = {}) {
    const direction = options.direction || "both";
    const seen = new Map();
    const consider = (edge, otherId) => {
      if (options.types && !options.types.includes(edge.type)) {
        return;
      }
      if (!seen.has(otherId)) {
        seen.set(otherId, { node: this.getNode(otherId), edge: edgeView(edge) });
      }
    };
    if (direction === "out" || direction === "both") {
      for (const edgeId of this.outAdj.get(String(id)) || []) {
        const edge = this.edges.get(edgeId);
        consider(edge, edge.to);
      }
    }
    if (direction === "in" || direction === "both") {
      for (const edgeId of this.inAdj.get(String(id)) || []) {
        const edge = this.edges.get(edgeId);
        consider(edge, edge.from);
      }
    }
    return [...seen.values()];
  }
  neighborIds(id, options = {}) {
    return this.neighbors(id, options).map((entry) => entry.node.id);
  }
  degree(id, options = {}) {
    this.requireNode(id);
    const direction = options.direction || "both";
    let total = 0;
    if (direction === "out" || direction === "both") {
      total += this.outAdj.get(String(id)).size;
    }
    if (direction === "in" || direction === "both") {
      total += this.inAdj.get(String(id)).size;
    }
    if (direction === "both") {
      for (const edgeId of this.outAdj.get(String(id))) {
        if (this.inAdj.get(String(id)).has(edgeId)) {
          total -= 1;
        }
      }
    }
    return total;
  }
  findNodes(filter = {}) {
    let candidates = null;
    if (filter.label && filter.prop !== undefined && filter.value !== undefined) {
      candidates = this.indexes.lookupProp(filter.label, filter.prop, filter.value);
    }
    if (candidates === null && filter.label && filter.props) {
      candidates = this.indexes.lookupComposite(filter.label, filter.props);
    }
    if (candidates === null && filter.label) {
      candidates = this.indexes.nodesByLabel(filter.label);
    }
    if (candidates === null) {
      candidates = this.nodeIds();
    }
    const out = [];
    for (const id of candidates) {
      const node = this.nodes.get(id);
      if (!node) {
        continue;
      }
      if (filter.labels && !filter.labels.every((label) => node.labels.has(label))) {
        continue;
      }
      if (filter.props) {
        let ok = true;
        for (const [key, value] of Object.entries(filter.props)) {
          if (node.props[key] !== value) {
            ok = false;
            break;
          }
        }
        if (!ok) {
          continue;
        }
      }
      if (filter.where && !filter.where(nodeView(node))) {
        continue;
      }
      out.push(nodeView(node));
      if (filter.limit && out.length >= filter.limit) {
        break;
      }
    }
    return out;
  }
  findEdges(filter = {}) {
    let candidates = filter.type ? this.indexes.edgesByType(filter.type) : this.edgeIds();
    const out = [];
    for (const id of candidates) {
      const edge = this.edges.get(id);
      if (!edge) {
        continue;
      }
      if (filter.from !== undefined && edge.from !== String(filter.from)) {
        continue;
      }
      if (filter.to !== undefined && edge.to !== String(filter.to)) {
        continue;
      }
      if (filter.props) {
        let ok = true;
        for (const [key, value] of Object.entries(filter.props)) {
          if (edge.props[key] !== value) {
            ok = false;
            break;
          }
        }
        if (!ok) {
          continue;
        }
      }
      if (filter.where && !filter.where(edgeView(edge))) {
        continue;
      }
      out.push(edgeView(edge));
      if (filter.limit && out.length >= filter.limit) {
        break;
      }
    }
    return out;
  }
  createPropIndex(label, prop) {
    const definition = this.indexes.definePropIndex(label, prop);
    this.indexes.rebuild(this.nodes.values(), this.edges.values());
    this.emit("createIndex", definition);
    return definition;
  }
  createCompositeIndex(label, props) {
    const definition = this.indexes.defineCompositeIndex(label, props);
    this.indexes.rebuild(this.nodes.values(), this.edges.values());
    this.emit("createIndex", definition);
    return definition;
  }
  createFulltextIndex(name, label, props) {
    const definition = this.indexes.defineFulltextIndex(name, label, props);
    this.indexes.rebuild(this.nodes.values(), this.edges.values());
    this.emit("createIndex", definition);
    return definition;
  }
  searchFulltext(name, query, options = {}) {
    const hits = this.indexes.searchFulltext(name, query, options);
    return hits.map((hit) => ({
      node: this.getNode(hit.nodeId),
      score: hit.score,
      matchedTerms: hit.matchedTerms,
    }));
  }
  clear() {
    this.nodes.clear();
    this.edges.clear();
    this.outAdj.clear();
    this.inAdj.clear();
    this.indexes.clear();
    this.nextNodeSeq = 1;
    this.nextEdgeSeq = 1;
    this.emit("clear", {});
  }
  snapshot() {
    return {
      version: 1,
      name: this.name,
      nextNodeSeq: this.nextNodeSeq,
      nextEdgeSeq: this.nextEdgeSeq,
      nodes: [...this.nodes.values()].map((node) => ({
        id: node.id,
        labels: [...node.labels],
        props: deepClone(node.props),
      })),
      edges: [...this.edges.values()].map((edge) => ({
        id: edge.id,
        type: edge.type,
        from: edge.from,
        to: edge.to,
        props: deepClone(edge.props),
      })),
      indexes: this.indexes.serializeDefinitions(),
      constraints: this.constraints.serialize(),
    };
  }
  restore(snapshot) {
    if (!snapshot || typeof snapshot !== "object") {
      throw new ValidationError("snapshot must be an object");
    }
    const wasSuppressed = this.suppressEvents;
    this.suppressEvents = true;
    try {
      this.nodes.clear();
      this.edges.clear();
      this.outAdj.clear();
      this.inAdj.clear();
      this.indexes.restoreDefinitions(snapshot.indexes || []);
      this.constraints.restore(snapshot.constraints || null);
      this.nextNodeSeq = snapshot.nextNodeSeq || 1;
      this.nextEdgeSeq = snapshot.nextEdgeSeq || 1;
      if (snapshot.name) {
        this.name = snapshot.name;
      }
      for (const item of snapshot.nodes || []) {
        const node = {
          id: String(item.id),
          labels: new Set(normalizeLabels(item.labels || [])),
          props: validateProps(item.props || {}),
        };
        if (this.nodes.has(node.id)) {
          throw new DuplicateError("node", node.id);
        }
        this.nodes.set(node.id, node);
        this.outAdj.set(node.id, new Set());
        this.inAdj.set(node.id, new Set());
      }
      for (const item of snapshot.edges || []) {
        const edge = {
          id: String(item.id),
          type: item.type,
          from: String(item.from),
          to: String(item.to),
          props: validateProps(item.props || {}),
        };
        if (this.edges.has(edge.id)) {
          throw new DuplicateError("edge", edge.id);
        }
        if (!this.nodes.has(edge.from) || !this.nodes.has(edge.to)) {
          throw new ValidationError(`edge ${edge.id} references missing node`);
        }
        this.edges.set(edge.id, edge);
        this.outAdj.get(edge.from).add(edge.id);
        this.inAdj.get(edge.to).add(edge.id);
      }
      this.indexes.rebuild(this.nodes.values(), this.edges.values());
    } finally {
      this.suppressEvents = wasSuppressed;
    }
    this.emit("restore", { nodes: this.nodeCount, edges: this.edgeCount });
    return this.stats();
  }
  stats() {
    const labelCounts = {};
    for (const label of this.labels()) {
      labelCounts[label] = this.indexes.labelCardinality(label);
    }
    const typeCounts = {};
    for (const type of this.edgeTypes()) {
      typeCounts[type] = this.indexes.edgesByType(type).length;
    }
    let selfLoops = 0;
    for (const edge of this.edges.values()) {
      if (edge.from === edge.to) {
        selfLoops++;
      }
    }
    return {
      name: this.name,
      nodes: this.nodeCount,
      edges: this.edgeCount,
      labels: labelCounts,
      edgeTypes: typeCounts,
      selfLoops,
      density: this.nodeCount > 1 ? this.edgeCount / (this.nodeCount * (this.nodeCount - 1)) : 0,
      avgDegree: this.nodeCount > 0 ? (2 * this.edgeCount) / this.nodeCount : 0,
      indexes: this.indexes.stats(),
      constraints: this.constraints.list().length,
    };
  }
}
