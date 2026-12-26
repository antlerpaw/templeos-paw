function itemBbox(item) {
  if (item.minX !== undefined) return item;
  if (item.bbox) return item.bbox;
  const x = item.x ?? item.lon;
  const y = item.y ?? item.lat;
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("item needs x/y or lon/lat or bbox");
  return { minX: x, minY: y, maxX: x, maxY: y };
}
function unionBbox(a, b) {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}
function bboxArea(b) {
  return Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY);
}
function bboxMargin(b) {
  return (b.maxX - b.minX) + (b.maxY - b.minY);
}
function intersects(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}
function containsBbox(outer, inner) {
  return outer.minX <= inner.minX && outer.minY <= inner.minY && outer.maxX >= inner.maxX && outer.maxY >= inner.maxY;
}
function enlargement(bbox, added) {
  return bboxArea(unionBbox(bbox, added)) - bboxArea(bbox);
}
class RTreeNode {
  constructor(leaf) {
    this.leaf = leaf;
    this.children = [];
    this.bbox = null;
    this.height = leaf ? 1 : 0;
  }
}
export class RTree {
  constructor(maxEntries = 9) {
    if (!Number.isInteger(maxEntries) || maxEntries < 4) throw new RangeError("maxEntries must be integer >= 4");
    this.maxEntries = maxEntries;
    this.minEntries = Math.max(2, Math.ceil(maxEntries * 0.4));
    this.root = new RTreeNode(true);
    this._size = 0;
  }
  get size() {
    return this._size;
  }
  clear() {
    this.root = new RTreeNode(true);
    this._size = 0;
    return this;
  }
  _recalc(node) {
    if (!node.children.length) {
      node.bbox = null;
      return;
    }
    let bbox = itemBbox(node.children[0]);
    if (!node.leaf) bbox = node.children[0].bbox;
    for (let i = 1; i < node.children.length; i++) {
      const childBox = node.leaf ? itemBbox(node.children[i]) : node.children[i].bbox;
      bbox = unionBbox(bbox, childBox);
    }
    node.bbox = bbox;
  }
  insert(item) {
    const bbox = itemBbox(item);
    const entry = item.minX !== undefined || item.bbox ? item : { ...item, minX: bbox.minX, minY: bbox.minY, maxX: bbox.maxX, maxY: bbox.maxY };
    this._insert(entry, this.root.height - 1);
    this._size++;
    return this;
  }
  _insert(entry, targetLevel) {
    const path = [];
    let node = this.root;
    void targetLevel;
    while (true) {
      path.push(node);
      if (node.leaf) break;
      node = this._chooseSubtree(node, itemBbox(entry));
    }
    node.children.push(entry);
    this._recalc(node);
    this._adjust(path);
  }
  _chooseSubtree(node, bbox) {
    let best = null;
    let bestEnlargement = Infinity;
    let bestArea = Infinity;
    for (const child of node.children) {
      const enl = enlargement(child.bbox, bbox);
      const area = bboxArea(child.bbox);
      if (enl < bestEnlargement || (enl === bestEnlargement && area < bestArea)) {
        best = child;
        bestEnlargement = enl;
        bestArea = area;
      }
    }
    return best;
  }
  _adjust(path) {
    for (let i = path.length - 1; i >= 0; i--) {
      const node = path[i];
      this._recalc(node);
      if (node.children.length > this.maxEntries) {
        const sibling = this._split(node);
        if (i === 0) {
          const newRoot = new RTreeNode(false);
          newRoot.children = [node, sibling];
          newRoot.height = node.height + 1;
          this._recalc(newRoot);
          this.root = newRoot;
        } else {
          const parent = path[i - 1];
          parent.children.push(sibling);
          this._recalc(parent);
        }
      }
    }
  }
  _split(node) {
    const axis = this._chooseSplitAxis(node);
    const sorted = node.children.slice().sort((a, b) => {
      const ba = node.leaf ? itemBbox(a) : a.bbox;
      const bb = node.leaf ? itemBbox(b) : b.bbox;
      return axis === "x" ? ba.minX - bb.minX : ba.minY - bb.minY;
    });
    const splitIndex = this._chooseSplitIndex(node, sorted);
    const sibling = new RTreeNode(node.leaf);
    sibling.height = node.height;
    node.children = sorted.slice(0, splitIndex);
    sibling.children = sorted.slice(splitIndex);
    this._recalc(node);
    this._recalc(sibling);
    return sibling;
  }
  _chooseSplitAxis(node) {
    const marginFor = (axis) => {
      const sorted = node.children.slice().sort((a, b) => {
        const ba = node.leaf ? itemBbox(a) : a.bbox;
        const bb = node.leaf ? itemBbox(b) : b.bbox;
        return axis === "x" ? ba.minX - bb.minX : ba.minY - bb.minY;
      });
      let margin = 0;
      for (let i = this.minEntries; i <= sorted.length - this.minEntries; i++) {
        margin += bboxMargin(this._bboxOfChildren(node, sorted.slice(0, i)));
        margin += bboxMargin(this._bboxOfChildren(node, sorted.slice(i)));
      }
      return margin;
    };
    return marginFor("x") <= marginFor("y") ? "x" : "y";
  }
  _bboxOfChildren(node, children) {
    let bbox = node.leaf ? itemBbox(children[0]) : children[0].bbox;
    for (let i = 1; i < children.length; i++) {
      bbox = unionBbox(bbox, node.leaf ? itemBbox(children[i]) : children[i].bbox);
    }
    return bbox;
  }
  _chooseSplitIndex(node, sorted) {
    let bestIndex = this.minEntries;
    let bestOverlap = Infinity;
    let bestArea = Infinity;
    for (let i = this.minEntries; i <= sorted.length - this.minEntries; i++) {
      const left = this._bboxOfChildren(node, sorted.slice(0, i));
      const right = this._bboxOfChildren(node, sorted.slice(i));
      const overlapBox = {
        minX: Math.max(left.minX, right.minX),
        minY: Math.max(left.minY, right.minY),
        maxX: Math.min(left.maxX, right.maxX),
        maxY: Math.min(left.maxY, right.maxY),
      };
      const overlap = overlapBox.maxX > overlapBox.minX && overlapBox.maxY > overlapBox.minY ? bboxArea(overlapBox) : 0;
      const area = bboxArea(left) + bboxArea(right);
      if (overlap < bestOverlap || (overlap === bestOverlap && area < bestArea)) {
        bestOverlap = overlap;
        bestArea = area;
        bestIndex = i;
      }
    }
    return bestIndex;
  }
  load(items) {
    if (!items.length) return this;
    if (this._size === 0) {
      this.root = this._build(items.map((item) => {
        const bbox = itemBbox(item);
        return item.minX !== undefined || item.bbox ? item : { ...item, ...bbox };
      }));
      this._size = items.length;
    } else {
      for (const item of items) this.insert(item);
    }
    return this;
  }
  _build(entries) {
    if (entries.length <= this.maxEntries) {
      const leaf = new RTreeNode(true);
      leaf.children = entries.slice();
      this._recalc(leaf);
      return leaf;
    }
    const nodeCount = Math.ceil(entries.length / this.maxEntries);
    const sliceCount = Math.ceil(Math.sqrt(nodeCount));
    const sliceSize = Math.ceil(entries.length / sliceCount);
    const sortedByX = entries.slice().sort((a, b) => itemBbox(a).minX - itemBbox(b).minX);
    const children = [];
    for (let i = 0; i < sortedByX.length; i += sliceSize) {
      const slice = sortedByX.slice(i, i + sliceSize).sort((a, b) => itemBbox(a).minY - itemBbox(b).minY);
      for (let j = 0; j < slice.length; j += this.maxEntries) {
        children.push(this._build(slice.slice(j, j + this.maxEntries)));
      }
    }
    if (children.length === 1) return children[0];
    const parent = new RTreeNode(false);
    parent.children = children;
    parent.height = children[0].height + 1;
    this._recalc(parent);
    if (children.length > this.maxEntries) {
      const wrapped = this._buildNodes(children);
      return wrapped;
    }
    return parent;
  }
  _buildNodes(nodes) {
    if (nodes.length <= this.maxEntries) {
      const parent = new RTreeNode(false);
      parent.children = nodes;
      parent.height = nodes[0].height + 1;
      this._recalc(parent);
      return parent;
    }
    const groups = [];
    const sorted = nodes.slice().sort((a, b) => a.bbox.minX - b.bbox.minX);
    for (let i = 0; i < sorted.length; i += this.maxEntries) {
      const parent = new RTreeNode(false);
      parent.children = sorted.slice(i, i + this.maxEntries);
      parent.height = parent.children[0].height + 1;
      this._recalc(parent);
      groups.push(parent);
    }
    return this._buildNodes(groups);
  }
  search(bbox) {
    const query = normalizeQueryBbox(bbox);
    const results = [];
    const stack = [this.root];
    while (stack.length) {
      const node = stack.pop();
      if (!node.bbox || !intersects(node.bbox, query)) continue;
      if (node.leaf) {
        for (const child of node.children) {
          if (intersects(itemBbox(child), query)) results.push(child);
        }
      } else {
        for (const child of node.children) {
          if (child.bbox && intersects(child.bbox, query)) stack.push(child);
        }
      }
    }
    return results;
  }
  collides(bbox) {
    const query = normalizeQueryBbox(bbox);
    const stack = [this.root];
    while (stack.length) {
      const node = stack.pop();
      if (!node.bbox || !intersects(node.bbox, query)) continue;
      if (node.leaf) {
        for (const child of node.children) if (intersects(itemBbox(child), query)) return true;
      } else {
        for (const child of node.children) if (child.bbox && intersects(child.bbox, query)) stack.push(child);
      }
    }
    return false;
  }
  remove(item) {
    const bbox = itemBbox(item);
    const removed = this._removeFrom(this.root, item, bbox);
    if (removed) {
      this._size--;
      if (!this.root.leaf && this.root.children.length === 1) this.root = this.root.children[0];
      this._recalc(this.root);
    }
    return removed;
  }
  _removeFrom(node, item, bbox) {
    if (!node.bbox || !intersects(node.bbox, bbox)) return false;
    if (node.leaf) {
      const idx = node.children.findIndex((c) => c === item || (c.id !== undefined && c.id === item.id));
      if (idx === -1) return false;
      node.children.splice(idx, 1);
      this._recalc(node);
      return true;
    }
    for (let i = 0; i < node.children.length; i++) {
      if (this._removeFrom(node.children[i], item, bbox)) {
        if (!node.children[i].children.length) node.children.splice(i, 1);
        this._recalc(node);
        return true;
      }
    }
    return false;
  }
  all() {
    const out = [];
    const stack = [this.root];
    while (stack.length) {
      const node = stack.pop();
      if (node.leaf) out.push(...node.children);
      else stack.push(...node.children);
    }
    return out;
  }
  nearest(x, y, k = 1) {
    const candidates = [];
    const distToBbox = (b) => {
      const dx = x < b.minX ? b.minX - x : x > b.maxX ? x - b.maxX : 0;
      const dy = y < b.minY ? b.minY - y : y > b.maxY ? y - b.maxY : 0;
      return Math.hypot(dx, dy);
    };
    const queue = [{ node: this.root, dist: this.root.bbox ? distToBbox(this.root.bbox) : 0 }];
    while (queue.length) {
      queue.sort((a, b) => a.dist - b.dist);
      const { node, dist } = queue.shift();
      if (candidates.length >= k && dist > candidates[candidates.length - 1].distance) continue;
      if (node.leaf) {
        for (const child of node.children) {
          const b = itemBbox(child);
          const cx = (b.minX + b.maxX) / 2;
          const cy = (b.minY + b.maxY) / 2;
          candidates.push({ item: child, distance: Math.hypot(cx - x, cy - y) });
        }
        candidates.sort((a, b) => a.distance - b.distance);
        if (candidates.length > k) candidates.length = k;
      } else {
        for (const child of node.children) {
          if (child.bbox) queue.push({ node: child, dist: distToBbox(child.bbox) });
        }
      }
    }
    return candidates;
  }
  toJSON() {
    return { maxEntries: this.maxEntries, items: this.all() };
  }
  static fromJSON(data) {
    const tree = new RTree(data.maxEntries ?? 9);
    tree.load(data.items ?? []);
    return tree;
  }
}
function normalizeQueryBbox(bbox) {
  if (bbox.minX !== undefined) return bbox;
  return { minX: bbox.minLon ?? bbox.west, minY: bbox.minLat ?? bbox.south, maxX: bbox.maxLon ?? bbox.east, maxY: bbox.maxLat ?? bbox.north };
}
export class QuadTree {
  constructor(bounds, capacity = 8, maxDepth = 12, depth = 0) {
    this.bounds = normalizeQueryBbox(bounds);
    this.capacity = capacity;
    this.maxDepth = maxDepth;
    this.depth = depth;
    this.points = [];
    this.children = null;
    this._size = 0;
  }
  get size() {
    if (!this.children) return this.points.length;
    return this.children.reduce((sum, c) => sum + c.size, 0);
  }
  _contains(x, y) {
    return x >= this.bounds.minX && x <= this.bounds.maxX && y >= this.bounds.minY && y <= this.bounds.maxY;
  }
  insert(point) {
    const x = point.x ?? point.lon;
    const y = point.y ?? point.lat;
    if (!this._contains(x, y)) return false;
    if (this.children) {
      for (const child of this.children) if (child.insert(point)) return true;
      return false;
    }
    this.points.push(point);
    if (this.points.length > this.capacity && this.depth < this.maxDepth) this._subdivide();
    return true;
  }
  _subdivide() {
    const { minX, minY, maxX, maxY } = this.bounds;
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const make = (b) => new QuadTree(b, this.capacity, this.maxDepth, this.depth + 1);
    this.children = [
      make({ minX, minY: midY, maxX: midX, maxY }),
      make({ minX: midX, minY: midY, maxX, maxY }),
      make({ minX, minY, maxX: midX, maxY: midY }),
      make({ minX: midX, minY, maxX, maxY: midY }),
    ];
    const old = this.points;
    this.points = [];
    for (const p of old) {
      let placed = false;
      for (const child of this.children) {
        if (child.insert(p)) {
          placed = true;
          break;
        }
      }
      if (!placed) this.points.push(p);
    }
  }
  queryRange(bbox, found = []) {
    const query = normalizeQueryBbox(bbox);
    if (!intersects(this.bounds, query)) return found;
    for (const p of this.points) {
      const x = p.x ?? p.lon;
      const y = p.y ?? p.lat;
      if (x >= query.minX && x <= query.maxX && y >= query.minY && y <= query.maxY) found.push(p);
    }
    if (this.children) for (const child of this.children) child.queryRange(query, found);
    return found;
  }
  queryCircle(cx, cy, radius, found = []) {
    const bbox = { minX: cx - radius, minY: cy - radius, maxX: cx + radius, maxY: cy + radius };
    if (!intersects(this.bounds, bbox)) return found;
    for (const p of this.points) {
      const x = p.x ?? p.lon;
      const y = p.y ?? p.lat;
      if (Math.hypot(x - cx, y - cy) <= radius) found.push(p);
    }
    if (this.children) for (const child of this.children) child.queryCircle(cx, cy, radius, found);
    return found;
  }
  nearest(x, y, best = null) {
    const distToBounds = () => {
      const dx = x < this.bounds.minX ? this.bounds.minX - x : x > this.bounds.maxX ? x - this.bounds.maxX : 0;
      const dy = y < this.bounds.minY ? this.bounds.minY - y : y > this.bounds.maxY ? y - this.bounds.maxY : 0;
      return Math.hypot(dx, dy);
    };
    if (best && distToBounds() > best.distance) return best;
    for (const p of this.points) {
      const px = p.x ?? p.lon;
      const py = p.y ?? p.lat;
      const d = Math.hypot(px - x, py - y);
      if (!best || d < best.distance) best = { point: p, distance: d };
    }
    if (this.children) {
      const ordered = this.children.slice().sort((a, b) => {
        const da = Math.hypot((a.bounds.minX + a.bounds.maxX) / 2 - x, (a.bounds.minY + a.bounds.maxY) / 2 - y);
        const db = Math.hypot((b.bounds.minX + b.bounds.maxX) / 2 - x, (b.bounds.minY + b.bounds.maxY) / 2 - y);
        return da - db;
      });
      for (const child of ordered) best = child.nearest(x, y, best);
    }
    return best;
  }
  all(found = []) {
    found.push(...this.points);
    if (this.children) for (const child of this.children) child.all(found);
    return found;
  }
  clear() {
    this.points = [];
    this.children = null;
  }
}
export class GridIndex {
  constructor(cellSize) {
    if (!(cellSize > 0)) throw new RangeError("cellSize must be positive");
    this.cellSize = cellSize;
    this.cells = new Map();
    this._size = 0;
  }
  get size() {
    return this._size;
  }
  _key(cx, cy) {
    return `${cx},${cy}`;
  }
  insert(point) {
    const x = point.x ?? point.lon;
    const y = point.y ?? point.lat;
    const key = this._key(Math.floor(x / this.cellSize), Math.floor(y / this.cellSize));
    if (!this.cells.has(key)) this.cells.set(key, []);
    this.cells.get(key).push(point);
    this._size++;
    return this;
  }
  queryRadius(cx, cy, radius) {
    const results = [];
    const minCx = Math.floor((cx - radius) / this.cellSize);
    const maxCx = Math.floor((cx + radius) / this.cellSize);
    const minCy = Math.floor((cy - radius) / this.cellSize);
    const maxCy = Math.floor((cy + radius) / this.cellSize);
    for (let gx = minCx; gx <= maxCx; gx++) {
      for (let gy = minCy; gy <= maxCy; gy++) {
        const bucket = this.cells.get(this._key(gx, gy));
        if (!bucket) continue;
        for (const p of bucket) {
          const x = p.x ?? p.lon;
          const y = p.y ?? p.lat;
          if (Math.hypot(x - cx, y - cy) <= radius) results.push(p);
        }
      }
    }
    return results;
  }
  queryBbox(bbox) {
    const q = normalizeQueryBbox(bbox);
    const results = [];
    const minCx = Math.floor(q.minX / this.cellSize);
    const maxCx = Math.floor(q.maxX / this.cellSize);
    const minCy = Math.floor(q.minY / this.cellSize);
    const maxCy = Math.floor(q.maxY / this.cellSize);
    for (let gx = minCx; gx <= maxCx; gx++) {
      for (let gy = minCy; gy <= maxCy; gy++) {
        const bucket = this.cells.get(this._key(gx, gy));
        if (!bucket) continue;
        for (const p of bucket) {
          const x = p.x ?? p.lon;
          const y = p.y ?? p.lat;
          if (x >= q.minX && x <= q.maxX && y >= q.minY && y <= q.maxY) results.push(p);
        }
      }
    }
    return results;
  }
}
export { intersects as bboxIntersectsXY, containsBbox, unionBbox, bboxArea };
