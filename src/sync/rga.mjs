import { compareStrings, stableStringify } from "./bytes.mjs";
import { VectorClock, assertNodeId, dotKey, parseDotKey } from "./vector-clock.mjs";
import { sha256Hex, utf8Encode } from "./sha256.mjs";
export const RGA_ROOT = "root@0";
export function compareRgaIds(a, b) {
  if (a === b) {
    return 0;
  }
  if (a === RGA_ROOT) {
    return -1;
  }
  if (b === RGA_ROOT) {
    return 1;
  }
  const parsedA = parseDotKey(a);
  const parsedB = parseDotKey(b);
  if (parsedA.counter !== parsedB.counter) {
    return parsedA.counter < parsedB.counter ? -1 : 1;
  }
  return compareStrings(parsedA.nodeId, parsedB.nodeId);
}
export class RgaText {
  constructor(nodeId) {
    this.nodeId = assertNodeId(nodeId);
    this.counter = 0;
    this.vector = new VectorClock();
    this.nodes = new Map();
    this.nodes.set(RGA_ROOT, {
      id: RGA_ROOT,
      parent: null,
      char: "",
      deleted: true,
      children: [],
    });
    this.pending = [];
  }
  #nextId() {
    this.counter += 1;
    this.vector.set(this.nodeId, this.counter);
    return dotKey(this.nodeId, this.counter);
  }
  #visibleNodes() {
    const out = [];
    const visit = (id) => {
      const node = this.nodes.get(id);
      if (!node) {
        return;
      }
      if (id !== RGA_ROOT && !node.deleted) {
        out.push(node);
      }
      const children = [...node.children].sort((a, b) => compareRgaIds(b, a));
      for (const childId of children) {
        visit(childId);
      }
    };
    visit(RGA_ROOT);
    return out;
  }
  #allOrdered() {
    const out = [];
    const visit = (id) => {
      const node = this.nodes.get(id);
      if (!node) {
        return;
      }
      if (id !== RGA_ROOT) {
        out.push(node);
      }
      const children = [...node.children].sort((a, b) => compareRgaIds(b, a));
      for (const childId of children) {
        visit(childId);
      }
    };
    visit(RGA_ROOT);
    return out;
  }
  toString() {
    return this.#visibleNodes().map((node) => node.char).join("");
  }
  length() {
    return this.#visibleNodes().length;
  }
  charAt(index) {
    const visible = this.#visibleNodes();
    if (index < 0 || index >= visible.length) {
      return undefined;
    }
    return visible[index].char;
  }
  insert(index, text) {
    if (!Number.isInteger(index) || index < 0) {
      throw new RangeError("index must be non-negative integer");
    }
    if (typeof text !== "string") {
      throw new TypeError("text must be string");
    }
    const visible = this.#visibleNodes();
    if (index > visible.length) {
      throw new RangeError("insert index out of bounds");
    }
    let parent = index === 0 ? RGA_ROOT : visible[index - 1].id;
    const operations = [];
    for (const char of [...text]) {
      const id = this.#nextId();
      const operation = { type: "insert", id, parent, char };
      this.applyInsert(operation);
      operations.push(operation);
      parent = id;
    }
    return operations;
  }
  append(text) {
    return this.insert(this.length(), text);
  }
  prepend(text) {
    return this.insert(0, text);
  }
  delete(index, count = 1) {
    if (!Number.isInteger(index) || index < 0) {
      throw new RangeError("index must be non-negative integer");
    }
    if (!Number.isInteger(count) || count < 1) {
      throw new RangeError("count must be positive integer");
    }
    const visible = this.#visibleNodes();
    if (index >= visible.length) {
      throw new RangeError("delete index out of bounds");
    }
    const operations = [];
    const targets = visible.slice(index, index + count);
    for (const node of targets) {
      this.counter += 1;
      this.vector.set(this.nodeId, this.counter);
      const operation = {
        type: "delete",
        id: dotKey(this.nodeId, this.counter),
        target: node.id,
      };
      this.applyDelete(operation);
      operations.push(operation);
    }
    return operations;
  }
  applyInsert(operation) {
    if (!operation || operation.type !== "insert" || !operation.id || !operation.parent) {
      throw new TypeError("invalid RGA insert operation");
    }
    if (typeof operation.char !== "string" || [...operation.char].length !== 1) {
      throw new TypeError("RGA insert char must be single character");
    }
    if (this.nodes.has(operation.id)) {
      return false;
    }
    const parentNode = this.nodes.get(operation.parent);
    if (!parentNode) {
      this.pending.push({ ...operation });
      return false;
    }
    const parsed = parseDotKey(operation.id);
    if (parsed.counter > this.vector.get(parsed.nodeId)) {
      this.vector.set(parsed.nodeId, parsed.counter);
    }
    if (parsed.nodeId === this.nodeId && parsed.counter > this.counter) {
      this.counter = parsed.counter;
    }
    this.nodes.set(operation.id, {
      id: operation.id,
      parent: operation.parent,
      char: operation.char,
      deleted: false,
      children: [],
    });
    if (!parentNode.children.includes(operation.id)) {
      parentNode.children.push(operation.id);
    }
    this.#drainPending();
    return true;
  }
  applyDelete(operation) {
    if (!operation || operation.type !== "delete" || !operation.target) {
      throw new TypeError("invalid RGA delete operation");
    }
    const parsed = parseDotKey(operation.id);
    if (parsed.counter > this.vector.get(parsed.nodeId)) {
      this.vector.set(parsed.nodeId, parsed.counter);
    }
    if (parsed.nodeId === this.nodeId && parsed.counter > this.counter) {
      this.counter = parsed.counter;
    }
    const node = this.nodes.get(operation.target);
    if (!node) {
      this.pending.push({ ...operation });
      return false;
    }
    if (node.deleted) {
      return false;
    }
    node.deleted = true;
    node.deletedBy = operation.id;
    this.#drainPending();
    return true;
  }
  applyOperation(operation) {
    if (operation.type === "insert") {
      return this.applyInsert(operation);
    }
    if (operation.type === "delete") {
      return this.applyDelete(operation);
    }
    throw new TypeError(`unknown RGA operation ${operation.type}`);
  }
  #drainPending() {
    let progress = true;
    let guard = 0;
    while (progress && this.pending.length > 0 && guard < 10000) {
      progress = false;
      guard++;
      const remaining = [];
      for (const operation of this.pending) {
        if (operation.type === "insert" && this.nodes.has(operation.parent) && !this.nodes.has(operation.id)) {
          const parentNode = this.nodes.get(operation.parent);
          this.nodes.set(operation.id, {
            id: operation.id,
            parent: operation.parent,
            char: operation.char,
            deleted: false,
            children: [],
          });
          if (!parentNode.children.includes(operation.id)) {
            parentNode.children.push(operation.id);
          }
          progress = true;
        } else if (operation.type === "delete" && this.nodes.has(operation.target)) {
          const node = this.nodes.get(operation.target);
          if (!node.deleted) {
            node.deleted = true;
            node.deletedBy = operation.id;
          }
          progress = true;
        } else if (operation.type === "insert" && this.nodes.has(operation.id)) {
          progress = true;
        } else {
          remaining.push(operation);
        }
      }
      this.pending = remaining;
    }
  }
  merge(other) {
    const source = other instanceof RgaText ? other.toJSON() : other;
    if (!source || !Array.isArray(source.nodes)) {
      throw new TypeError("merge source must be RgaText or JSON");
    }
    let applied = 0;
    const sorted = [...source.nodes].sort((a, b) => compareRgaIds(a.id, b.id));
    for (const node of sorted) {
      if (node.id === RGA_ROOT) {
        continue;
      }
      if (!this.nodes.has(node.id)) {
        const ok = this.applyInsert({
          type: "insert",
          id: node.id,
          parent: node.parent,
          char: node.char,
        });
        if (ok) {
          applied++;
        }
      }
    }
    this.#drainPending();
    for (const node of sorted) {
      if (node.deleted && node.id !== RGA_ROOT) {
        const local = this.nodes.get(node.id);
        if (local && !local.deleted) {
          local.deleted = true;
          local.deletedBy = node.deletedBy || null;
          applied++;
        }
      }
    }
    if (source.clock) {
      this.vector.merge(source.clock);
    }
    const own = this.vector.get(this.nodeId);
    if (own > this.counter) {
      this.counter = own;
    }
    return { applied, text: this.toString(), pending: this.pending.length };
  }
  operationsSince(remoteClock) {
    const remote = remoteClock instanceof VectorClock ? remoteClock : new VectorClock(remoteClock || {});
    const operations = [];
    for (const node of this.#allOrdered()) {
      const parsed = parseDotKey(node.id);
      if (parsed.counter > remote.get(parsed.nodeId)) {
        operations.push({ type: "insert", id: node.id, parent: node.parent, char: node.char });
      }
      if (node.deleted && node.deletedBy) {
        const deleteParsed = parseDotKey(node.deletedBy);
        if (deleteParsed.counter > remote.get(deleteParsed.nodeId)) {
          operations.push({ type: "delete", id: node.deletedBy, target: node.id });
        }
      }
    }
    operations.sort((a, b) => compareRgaIds(a.id, b.id));
    return operations;
  }
  applyOperations(operations) {
    let applied = 0;
    const sorted = [...operations].sort((a, b) => compareRgaIds(a.id, b.id));
    for (const operation of sorted) {
      if (this.applyOperation(operation)) {
        applied++;
      }
    }
    this.#drainPending();
    return { applied, pending: this.pending.length, text: this.toString() };
  }
  tombstoneCount() {
    let count = 0;
    for (const node of this.nodes.values()) {
      if (node.id !== RGA_ROOT && node.deleted) {
        count++;
      }
    }
    return count;
  }
  nodeCount() {
    return this.nodes.size - 1;
  }
  compact(acknowledgedClock) {
    const ack = acknowledgedClock instanceof VectorClock ? acknowledgedClock : new VectorClock(acknowledgedClock || {});
    let removed = 0;
    for (const node of [...this.nodes.values()]) {
      if (node.id === RGA_ROOT || !node.deleted || node.children.length > 0) {
        continue;
      }
      const parsed = parseDotKey(node.id);
      if (parsed.counter > ack.get(parsed.nodeId)) {
        continue;
      }
      const parent = this.nodes.get(node.parent);
      if (parent) {
        parent.children = parent.children.filter((child) => child !== node.id);
      }
      this.nodes.delete(node.id);
      removed++;
    }
    return removed;
  }
  clone(newNodeId = this.nodeId) {
    const copy = RgaText.fromJSON(newNodeId, this.toJSON());
    return copy;
  }
  hashHex() {
    return sha256Hex(utf8Encode(stableStringify(this.toJSON())));
  }
  toJSON() {
    const nodes = [];
    for (const node of this.nodes.values()) {
      nodes.push({
        id: node.id,
        parent: node.parent,
        char: node.char,
        deleted: node.deleted,
        deletedBy: node.deletedBy || null,
        children: [...node.children],
      });
    }
    nodes.sort((a, b) => compareRgaIds(a.id, b.id));
    return {
      type: "rga-text",
      nodeId: this.nodeId,
      counter: this.counter,
      clock: this.vector.toJSON(),
      nodes,
      pending: this.pending.map((item) => ({ ...item })),
    };
  }
  static fromJSON(nodeId, json) {
    const text = new RgaText(nodeId || json.nodeId);
    text.vector = new VectorClock(json.clock || {});
    text.counter = json.nodeId === text.nodeId ? json.counter || 0 : text.vector.get(text.nodeId);
    text.nodes = new Map();
    for (const node of json.nodes || []) {
      text.nodes.set(node.id, {
        id: node.id,
        parent: node.parent,
        char: node.char,
        deleted: Boolean(node.deleted),
        deletedBy: node.deletedBy || null,
        children: [...(node.children || [])],
      });
    }
    if (!text.nodes.has(RGA_ROOT)) {
      text.nodes.set(RGA_ROOT, { id: RGA_ROOT, parent: null, char: "", deleted: true, children: [] });
    }
    for (const node of text.nodes.values()) {
      if (node.parent && text.nodes.has(node.parent)) {
        const parent = text.nodes.get(node.parent);
        if (!parent.children.includes(node.id)) {
          parent.children.push(node.id);
        }
      }
    }
    text.pending = (json.pending || []).map((item) => ({ ...item }));
    text.#drainPending();
    return text;
  }
  static fromString(nodeId, value) {
    const text = new RgaText(nodeId);
    text.append(value);
    return text;
  }
}
export function diffRga(a, b) {
  const textA = a instanceof RgaText ? a.toString() : String(a);
  const textB = b instanceof RgaText ? b.toString() : String(b);
  let prefix = 0;
  while (prefix < textA.length && prefix < textB.length && textA[prefix] === textB[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < textA.length - prefix &&
    suffix < textB.length - prefix &&
    textA[textA.length - 1 - suffix] === textB[textB.length - 1 - suffix]
  ) {
    suffix++;
  }
  return {
    prefix,
    suffix,
    removed: textA.slice(prefix, textA.length - suffix),
    inserted: textB.slice(prefix, textB.length - suffix),
  };
}
export function applyTextDiff(rga, nextText) {
  const current = rga.toString();
  const diff = diffRga(current, nextText);
  const operations = [];
  if (diff.removed.length > 0) {
    operations.push(...rga.delete(diff.prefix, [...diff.removed].length));
  }
  if (diff.inserted.length > 0) {
    operations.push(...rga.insert(diff.prefix, diff.inserted));
  }
  return operations;
}
