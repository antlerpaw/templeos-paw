import { PAGE_TYPES, Pager } from "./pager.mjs";
import {
  CorruptionError,
  DatabaseError,
  compareValues,
  deepClone,
  lowerBound,
  utf8Decode,
  utf8Encode,
} from "./util.mjs";

const OVERFLOW_THRESHOLD = 384;

export class BPlusTree {
  constructor(options = {}) {
    this.pager = options.pager ?? new Pager(options);
    this.order = options.order ?? 32;
    if (!Number.isInteger(this.order) || this.order < 4) {
      throw new DatabaseError("B+tree order must be an integer >= 4", "CONFIG");
    }
    this.minKeys = Math.floor(this.order / 2);
    this.size = 0;
    this.rootId = options.rootId ?? -1;
    this.stats = {
      inserts: 0,
      updates: 0,
      deletes: 0,
      searches: 0,
      splits: 0,
      merges: 0,
      borrows: 0,
      rangeScans: 0,
    };
    if (this.rootId === -1) {
      this.rootId = this.createNode(true);
    } else if (options.size !== undefined) {
      this.size = options.size;
    } else {
      this.size = this.countEntries();
    }
  }
  createNode(leaf) {
    const page = this.pager.allocate(
      leaf ? PAGE_TYPES.leaf : PAGE_TYPES.internal,
    );
    const node = {
      leaf,
      keys: [],
      values: [],
      children: [],
      next: -1,
    };
    this.saveNode(page.id, node);
    return page.id;
  }
  loadNode(pageId) {
    const page = this.pager.fetch(pageId);
    const payload = page.readPayload();
    if (payload.length === 0) {
      throw new CorruptionError(`B+tree page ${pageId} is empty`);
    }
    let node;
    try {
      node = JSON.parse(utf8Decode(payload));
    } catch {
      throw new CorruptionError(`B+tree page ${pageId} is not valid JSON`);
    }
    if (typeof node.leaf !== "boolean" || !Array.isArray(node.keys)) {
      throw new CorruptionError(`B+tree page ${pageId} has bad node shape`);
    }
    if (!Array.isArray(node.values) || !Array.isArray(node.children)) {
      throw new CorruptionError(`B+tree page ${pageId} has bad arrays`);
    }
    return node;
  }
  saveNode(pageId, node) {
    const page = this.pager.fetch(pageId);
    page.type = node.leaf ? PAGE_TYPES.leaf : PAGE_TYPES.internal;
    page.nextPage = node.next;
    const payload = utf8Encode(JSON.stringify(node));
    page.writePayload(payload);
    this.pager.markDirty(page);
  }
  wrapValue(value) {
    const encoded = utf8Encode(JSON.stringify(value ?? null));
    if (encoded.length > OVERFLOW_THRESHOLD) {
      const overflowId = this.pager.writeOverflow(encoded);
      return { o: overflowId };
    }
    return { v: deepClone(value ?? null) };
  }
  unwrapValue(wrapped) {
    if (wrapped && typeof wrapped === "object" && "o" in wrapped) {
      const bytes = this.pager.readOverflow(wrapped.o);
      return JSON.parse(utf8Decode(bytes));
    }
    return deepClone(wrapped.v);
  }
  releaseValue(wrapped) {
    if (wrapped && typeof wrapped === "object" && "o" in wrapped) {
      this.pager.freeOverflow(wrapped.o);
    }
  }
  validateKey(key) {
    if (key === null || key === undefined) {
      throw new DatabaseError("B+tree key cannot be null", "KEY");
    }
    if (typeof key === "string" && key.length > 1024) {
      throw new DatabaseError("B+tree string key too long", "KEY");
    }
    if (typeof key === "number" && !Number.isFinite(key)) {
      throw new DatabaseError("B+tree numeric key must be finite", "KEY");
    }
    if (typeof key !== "string" && typeof key !== "number") {
      throw new DatabaseError(`unsupported B+tree key ${typeof key}`, "KEY");
    }
  }
  childIndexFor(node, key) {
    let index = 0;
    while (
      index < node.keys.length &&
      compareValues(key, node.keys[index]) >= 0
    ) {
      index++;
    }
    return index;
  }
  findLeaf(key) {
    let pageId = this.rootId;
    let node = this.loadNode(pageId);
    while (!node.leaf) {
      const index = this.childIndexFor(node, key);
      pageId = node.children[index];
      node = this.loadNode(pageId);
    }
    return { pageId, node };
  }
  leftmostLeaf() {
    let pageId = this.rootId;
    let node = this.loadNode(pageId);
    while (!node.leaf) {
      pageId = node.children[0];
      node = this.loadNode(pageId);
    }
    return { pageId, node };
  }
  get(key) {
    this.validateKey(key);
    this.stats.searches++;
    const { node } = this.findLeaf(key);
    const index = lowerBound(node.keys, key);
    if (index < node.keys.length && compareValues(node.keys[index], key) === 0) {
      return this.unwrapValue(node.values[index]);
    }
    return undefined;
  }
  has(key) {
    return this.get(key) !== undefined;
  }
  getOrDefault(key, fallback) {
    const value = this.get(key);
    if (value === undefined) {
      return fallback;
    }
    return value;
  }
  insert(key, value) {
    this.validateKey(key);
    const result = this.insertInto(this.rootId, key, value);
    if (result.inserted) {
      this.size++;
      this.stats.inserts++;
    } else {
      this.stats.updates++;
    }
    if (result.split) {
      const newRootId = this.createNode(false);
      const newRoot = {
        leaf: false,
        keys: [result.split.key],
        values: [],
        children: [this.rootId, result.split.rightId],
        next: -1,
      };
      this.saveNode(newRootId, newRoot);
      this.rootId = newRootId;
    }
    return result.inserted;
  }
  upsert(key, value) {
    return this.insert(key, value);
  }
  insertInto(pageId, key, value) {
    const node = this.loadNode(pageId);
    if (node.leaf) {
      return this.insertIntoLeaf(pageId, node, key, value);
    }
    const childIndex = this.childIndexFor(node, key);
    const childId = node.children[childIndex];
    const result = this.insertInto(childId, key, value);
    if (!result.split) {
      return { inserted: result.inserted, split: null };
    }
    node.keys.splice(childIndex, 0, result.split.key);
    node.children.splice(childIndex + 1, 0, result.split.rightId);
    if (node.keys.length <= this.order) {
      this.saveNode(pageId, node);
      return { inserted: result.inserted, split: null };
    }
    const split = this.splitInternal(pageId, node);
    return { inserted: result.inserted, split };
  }
  insertIntoLeaf(pageId, node, key, value) {
    const index = lowerBound(node.keys, key);
    if (index < node.keys.length && compareValues(node.keys[index], key) === 0) {
      this.releaseValue(node.values[index]);
      node.values[index] = this.wrapValue(value);
      this.saveNode(pageId, node);
      return { inserted: false, split: null };
    }
    node.keys.splice(index, 0, key);
    node.values.splice(index, 0, this.wrapValue(value));
    if (node.keys.length <= this.order) {
      this.saveNode(pageId, node);
      return { inserted: true, split: null };
    }
    const split = this.splitLeaf(pageId, node);
    return { inserted: true, split };
  }
  splitLeaf(pageId, node) {
    const mid = Math.ceil(node.keys.length / 2);
    const rightId = this.createNode(true);
    const right = {
      leaf: true,
      keys: node.keys.slice(mid),
      values: node.values.slice(mid),
      children: [],
      next: node.next,
    };
    node.keys = node.keys.slice(0, mid);
    node.values = node.values.slice(0, mid);
    node.next = rightId;
    this.saveNode(pageId, node);
    this.saveNode(rightId, right);
    this.stats.splits++;
    return { key: right.keys[0], rightId };
  }
  splitInternal(pageId, node) {
    const mid = Math.floor(node.keys.length / 2);
    const promoted = node.keys[mid];
    const rightId = this.createNode(false);
    const right = {
      leaf: false,
      keys: node.keys.slice(mid + 1),
      values: [],
      children: node.children.slice(mid + 1),
      next: -1,
    };
    node.keys = node.keys.slice(0, mid);
    node.children = node.children.slice(0, mid + 1);
    this.saveNode(pageId, node);
    this.saveNode(rightId, right);
    this.stats.splits++;
    return { key: promoted, rightId };
  }
  delete(key) {
    this.validateKey(key);
    const result = this.deleteFrom(this.rootId, key);
    if (!result.deleted) {
      return false;
    }
    this.size--;
    this.stats.deletes++;
    const root = this.loadNode(this.rootId);
    if (!root.leaf && root.keys.length === 0) {
      const oldRoot = this.rootId;
      this.rootId = root.children[0];
      this.pager.free(oldRoot);
    }
    return true;
  }
  deleteFrom(pageId, key) {
    const node = this.loadNode(pageId);
    if (node.leaf) {
      const index = lowerBound(node.keys, key);
      if (
        index >= node.keys.length ||
        compareValues(node.keys[index], key) !== 0
      ) {
        return { deleted: false };
      }
      this.releaseValue(node.values[index]);
      node.keys.splice(index, 1);
      node.values.splice(index, 1);
      this.saveNode(pageId, node);
      return { deleted: true };
    }
    const childIndex = this.childIndexFor(node, key);
    const childId = node.children[childIndex];
    const result = this.deleteFrom(childId, key);
    if (!result.deleted) {
      return { deleted: false };
    }
    const child = this.loadNode(childId);
    if (child.keys.length >= this.minKeys) {
      return { deleted: true };
    }
    this.rebalance(pageId, childIndex);
    return { deleted: true };
  }
  rebalance(parentId, childIndex) {
    const parent = this.loadNode(parentId);
    const childId = parent.children[childIndex];
    const child = this.loadNode(childId);
    if (childIndex > 0) {
      const leftId = parent.children[childIndex - 1];
      const left = this.loadNode(leftId);
      if (left.keys.length > this.minKeys) {
        this.borrowFromLeft(parent, childIndex, left, child);
        this.saveNode(leftId, left);
        this.saveNode(childId, child);
        this.saveNode(parentId, parent);
        this.stats.borrows++;
        return;
      }
    }
    if (childIndex < parent.children.length - 1) {
      const rightId = parent.children[childIndex + 1];
      const right = this.loadNode(rightId);
      if (right.keys.length > this.minKeys) {
        this.borrowFromRight(parent, childIndex, child, right);
        this.saveNode(rightId, right);
        this.saveNode(childId, child);
        this.saveNode(parentId, parent);
        this.stats.borrows++;
        return;
      }
    }
    if (childIndex > 0) {
      const leftId = parent.children[childIndex - 1];
      const left = this.loadNode(leftId);
      this.mergeNodes(parent, childIndex - 1, left, child);
      this.saveNode(leftId, left);
      this.saveNode(parentId, parent);
      this.pager.free(childId);
      this.stats.merges++;
      return;
    }
    const rightId = parent.children[childIndex + 1];
    const right = this.loadNode(rightId);
    this.mergeNodes(parent, childIndex, child, right);
    this.saveNode(childId, child);
    this.saveNode(parentId, parent);
    this.pager.free(rightId);
    this.stats.merges++;
  }
  borrowFromLeft(parent, childIndex, left, child) {
    if (child.leaf) {
      const key = left.keys.pop();
      const value = left.values.pop();
      child.keys.unshift(key);
      child.values.unshift(value);
      parent.keys[childIndex - 1] = child.keys[0];
      return;
    }
    const separator = parent.keys[childIndex - 1];
    const promoted = left.keys.pop();
    const movedChild = left.children.pop();
    child.keys.unshift(separator);
    child.children.unshift(movedChild);
    parent.keys[childIndex - 1] = promoted;
  }
  borrowFromRight(parent, childIndex, child, right) {
    if (child.leaf) {
      const key = right.keys.shift();
      const value = right.values.shift();
      child.keys.push(key);
      child.values.push(value);
      parent.keys[childIndex] = right.keys[0];
      return;
    }
    const separator = parent.keys[childIndex];
    const promoted = right.keys.shift();
    const movedChild = right.children.shift();
    child.keys.push(separator);
    child.children.push(movedChild);
    parent.keys[childIndex] = promoted;
  }
  mergeNodes(parent, separatorIndex, left, right) {
    if (left.leaf) {
      left.keys.push(...right.keys);
      left.values.push(...right.values);
      left.next = right.next;
    } else {
      left.keys.push(parent.keys[separatorIndex]);
      left.keys.push(...right.keys);
      left.children.push(...right.children);
    }
    parent.keys.splice(separatorIndex, 1);
    parent.children.splice(separatorIndex + 1, 1);
  }
  *rangeScan(options = {}) {
    this.stats.rangeScans++;
    const start = options.start;
    const end = options.end;
    const startInclusive = options.startInclusive ?? true;
    const endInclusive = options.endInclusive ?? true;
    const limit = options.limit ?? Infinity;
    let emitted = 0;
    let current;
    if (start === undefined) {
      current = this.leftmostLeaf();
    } else {
      current = this.findLeaf(start);
    }
    while (current && emitted < limit) {
      const { node } = current;
      for (let i = 0; i < node.keys.length; i++) {
        const key = node.keys[i];
        if (start !== undefined) {
          const cmp = compareValues(key, start);
          if (cmp < 0 || (cmp === 0 && !startInclusive)) {
            continue;
          }
        }
        if (end !== undefined) {
          const cmp = compareValues(key, end);
          if (cmp > 0 || (cmp === 0 && !endInclusive)) {
            return;
          }
        }
        yield [key, this.unwrapValue(node.values[i])];
        emitted++;
        if (emitted >= limit) {
          return;
        }
      }
      if (node.next === -1) {
        return;
      }
      current = { pageId: node.next, node: this.loadNode(node.next) };
    }
  }
  entries(options = {}) {
    return [...this.rangeScan(options)];
  }
  keys(options = {}) {
    return this.entries(options).map(([key]) => key);
  }
  values(options = {}) {
    return this.entries(options).map(([, value]) => value);
  }
  first() {
    const { node } = this.leftmostLeaf();
    if (node.keys.length === 0) {
      return undefined;
    }
    return [node.keys[0], this.unwrapValue(node.values[0])];
  }
  last() {
    let pageId = this.rootId;
    let node = this.loadNode(pageId);
    while (!node.leaf) {
      pageId = node.children[node.children.length - 1];
      node = this.loadNode(pageId);
    }
    if (node.keys.length === 0) {
      return undefined;
    }
    const index = node.keys.length - 1;
    return [node.keys[index], this.unwrapValue(node.values[index])];
  }
  countEntries() {
    let count = 0;
    let current = this.leftmostLeaf();
    const seen = new Set();
    while (current) {
      if (seen.has(current.pageId)) {
        throw new CorruptionError("cycle in B+tree leaf chain");
      }
      seen.add(current.pageId);
      count += current.node.keys.length;
      if (current.node.next === -1) {
        break;
      }
      current = {
        pageId: current.node.next,
        node: this.loadNode(current.node.next),
      };
    }
    return count;
  }
  height() {
    let height = 1;
    let node = this.loadNode(this.rootId);
    while (!node.leaf) {
      node = this.loadNode(node.children[0]);
      height++;
    }
    return height;
  }
  nodeCounts() {
    let leaves = 0;
    let internal = 0;
    const stack = [this.rootId];
    const seen = new Set();
    while (stack.length > 0) {
      const pageId = stack.pop();
      if (seen.has(pageId)) {
        throw new CorruptionError("B+tree page referenced twice");
      }
      seen.add(pageId);
      const node = this.loadNode(pageId);
      if (node.leaf) {
        leaves++;
      } else {
        internal++;
        for (const childId of node.children) {
          stack.push(childId);
        }
      }
    }
    return { leaves, internal, total: leaves + internal };
  }
  clear() {
    const stack = [this.rootId];
    const pages = [];
    while (stack.length > 0) {
      const pageId = stack.pop();
      const node = this.loadNode(pageId);
      pages.push(pageId);
      if (node.leaf) {
        for (const wrapped of node.values) {
          this.releaseValue(wrapped);
        }
      } else {
        for (const childId of node.children) {
          stack.push(childId);
        }
      }
    }
    for (const pageId of pages) {
      this.pager.free(pageId);
    }
    this.rootId = this.createNode(true);
    this.size = 0;
  }
  bulkLoad(sortedEntries) {
    for (let i = 1; i < sortedEntries.length; i++) {
      if (compareValues(sortedEntries[i - 1][0], sortedEntries[i][0]) >= 0) {
        throw new DatabaseError("bulkLoad input must be strictly sorted", "KEY");
      }
    }
    this.clear();
    if (sortedEntries.length === 0) {
      return 0;
    }
    const leafCapacity = this.order;
    const leafCount = Math.ceil(sortedEntries.length / leafCapacity);
    const perLeaf = Math.ceil(sortedEntries.length / leafCount);
    let level = [];
    for (let start = 0; start < sortedEntries.length; start += perLeaf) {
      const chunk = sortedEntries.slice(start, start + perLeaf);
      const pageId = this.createNode(true);
      const node = {
        leaf: true,
        keys: chunk.map(([key]) => key),
        values: chunk.map(([, value]) => this.wrapValue(value)),
        children: [],
        next: -1,
      };
      this.saveNode(pageId, node);
      level.push({ pageId, firstKey: chunk[0][0] });
    }
    for (let i = 0; i < level.length; i++) {
      const node = this.loadNode(level[i].pageId);
      node.next = i + 1 < level.length ? level[i + 1].pageId : -1;
      this.saveNode(level[i].pageId, node);
    }
    while (level.length > 1) {
      const fanout = this.order + 1;
      const groupCount = Math.ceil(level.length / fanout);
      const perGroup = Math.ceil(level.length / groupCount);
      const nextLevel = [];
      for (let start = 0; start < level.length; start += perGroup) {
        const group = level.slice(start, start + perGroup);
        const pageId = this.createNode(false);
        const node = {
          leaf: false,
          keys: group.slice(1).map((entry) => entry.firstKey),
          values: [],
          children: group.map((entry) => entry.pageId),
          next: -1,
        };
        this.saveNode(pageId, node);
        nextLevel.push({ pageId, firstKey: group[0].firstKey });
      }
      level = nextLevel;
    }
    const emptyRoot = this.rootId;
    this.rootId = level[0].pageId;
    if (emptyRoot !== this.rootId) {
      this.pager.free(emptyRoot);
    }
    this.size = sortedEntries.length;
    return this.size;
  }
  validate() {
    const problems = [];
    let leafDepth = -1;
    let counted = 0;
    const visit = (pageId, depth, low, high, isRoot) => {
      const node = this.loadNode(pageId);
      for (let i = 1; i < node.keys.length; i++) {
        if (compareValues(node.keys[i - 1], node.keys[i]) >= 0) {
          problems.push(`page ${pageId} keys not strictly increasing`);
        }
      }
      if (!isRoot && node.keys.length < this.minKeys) {
        problems.push(`page ${pageId} underfull with ${node.keys.length} keys`);
      }
      if (node.keys.length > this.order) {
        problems.push(`page ${pageId} overfull with ${node.keys.length} keys`);
      }
      if (node.leaf) {
        if (leafDepth === -1) {
          leafDepth = depth;
        } else if (leafDepth !== depth) {
          problems.push(`leaf page ${pageId} at depth ${depth}, expected ${leafDepth}`);
        }
        if (node.values.length !== node.keys.length) {
          problems.push(`leaf page ${pageId} value count mismatch`);
        }
        for (const key of node.keys) {
          if (low !== undefined && compareValues(key, low) < 0) {
            problems.push(`key ${key} below separator bound ${low}`);
          }
          if (high !== undefined && compareValues(key, high) >= 0) {
            problems.push(`key ${key} above separator bound ${high}`);
          }
        }
        counted += node.keys.length;
        return;
      }
      if (node.children.length !== node.keys.length + 1) {
        problems.push(`internal page ${pageId} child count mismatch`);
        return;
      }
      for (let i = 0; i < node.children.length; i++) {
        const childLow = i === 0 ? low : node.keys[i - 1];
        const childHigh = i < node.keys.length ? node.keys[i] : high;
        visit(node.children[i], depth + 1, childLow, childHigh, false);
      }
    };
    visit(this.rootId, 0, undefined, undefined, true);
    if (counted !== this.size) {
      problems.push(`size field ${this.size} != counted ${counted}`);
    }
    const scanned = this.keys();
    for (let i = 1; i < scanned.length; i++) {
      if (compareValues(scanned[i - 1], scanned[i]) >= 0) {
        problems.push("leaf chain not strictly increasing");
        break;
      }
    }
    if (scanned.length !== counted) {
      problems.push(`leaf chain length ${scanned.length} != counted ${counted}`);
    }
    return { ok: problems.length === 0, problems, counted };
  }
  compactInto(newPager) {
    const entries = this.entries();
    const fresh = new BPlusTree({ pager: newPager, order: this.order });
    fresh.bulkLoad(entries);
    return fresh;
  }
  snapshotStats() {
    const counts = this.nodeCounts();
    return {
      size: this.size,
      height: this.height(),
      order: this.order,
      rootId: this.rootId,
      leafPages: counts.leaves,
      internalPages: counts.internal,
      totalPages: counts.total,
      fillRatio:
        counts.leaves === 0 ? 0 : this.size / (counts.leaves * this.order),
      ...this.stats,
    };
  }
}
