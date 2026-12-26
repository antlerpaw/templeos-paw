import { compareStrings, deepCloneJson, stableStringify } from "./bytes.mjs";
import { VectorClock, assertNodeId, dotKey, parseDotKey } from "./vector-clock.mjs";
import { sha256Hex, utf8Encode } from "./sha256.mjs";
export function elementKey(element) {
  return stableStringify(element);
}
export class OrSet {
  constructor(nodeId) {
    this.nodeId = assertNodeId(nodeId);
    this.counter = 0;
    this.vector = new VectorClock();
    this.adds = new Map();
    this.removes = new Set();
  }
  add(element) {
    this.counter += 1;
    this.vector.set(this.nodeId, this.counter);
    const tag = dotKey(this.nodeId, this.counter);
    const key = elementKey(element);
    if (!this.adds.has(key)) {
      this.adds.set(key, { element: deepCloneJson(element), tags: new Set() });
    }
    this.adds.get(key).tags.add(tag);
    return { element: deepCloneJson(element), tag, clock: this.vector.toJSON() };
  }
  remove(element) {
    const key = elementKey(element);
    const record = this.adds.get(key);
    const removedTags = [];
    if (record) {
      for (const tag of record.tags) {
        if (!this.removes.has(tag)) {
          this.removes.add(tag);
          removedTags.push(tag);
        }
      }
    }
    this.counter += 1;
    this.vector.set(this.nodeId, this.counter);
    return { element: deepCloneJson(element), removedTags, clock: this.vector.toJSON() };
  }
  has(element) {
    const record = this.adds.get(elementKey(element));
    if (!record) {
      return false;
    }
    for (const tag of record.tags) {
      if (!this.removes.has(tag)) {
        return true;
      }
    }
    return false;
  }
  values() {
    const out = [];
    for (const record of this.adds.values()) {
      let alive = false;
      for (const tag of record.tags) {
        if (!this.removes.has(tag)) {
          alive = true;
          break;
        }
      }
      if (alive) {
        out.push(deepCloneJson(record.element));
      }
    }
    out.sort((a, b) => compareStrings(stableStringify(a), stableStringify(b)));
    return out;
  }
  size() {
    return this.values().length;
  }
  tagsFor(element) {
    const record = this.adds.get(elementKey(element));
    if (!record) {
      return [];
    }
    return [...record.tags].sort(compareStrings);
  }
  liveTagsFor(element) {
    return this.tagsFor(element).filter((tag) => !this.removes.has(tag));
  }
  applyAdd(operation) {
    if (!operation || !operation.tag) {
      throw new TypeError("add operation missing tag");
    }
    const parsed = parseDotKey(operation.tag);
    if (parsed.counter > this.vector.get(parsed.nodeId)) {
      this.vector.set(parsed.nodeId, parsed.counter);
    }
    if (parsed.nodeId === this.nodeId && parsed.counter > this.counter) {
      this.counter = parsed.counter;
    }
    const key = elementKey(operation.element);
    if (!this.adds.has(key)) {
      this.adds.set(key, { element: deepCloneJson(operation.element), tags: new Set() });
    }
    const before = this.adds.get(key).tags.size;
    this.adds.get(key).tags.add(operation.tag);
    return this.adds.get(key).tags.size > before;
  }
  applyRemove(operation) {
    if (!operation || !Array.isArray(operation.removedTags)) {
      throw new TypeError("remove operation missing removedTags");
    }
    let changed = 0;
    for (const tag of operation.removedTags) {
      parseDotKey(tag);
      if (!this.removes.has(tag)) {
        this.removes.add(tag);
        changed++;
      }
    }
    if (operation.clock) {
      this.vector.merge(operation.clock);
      const own = this.vector.get(this.nodeId);
      if (own > this.counter) {
        this.counter = own;
      }
    }
    return changed;
  }
  merge(other) {
    const source = other instanceof OrSet ? other.toJSON() : other;
    if (!source || !Array.isArray(source.adds)) {
      throw new TypeError("merge source must be OrSet or JSON");
    }
    let addedTags = 0;
    for (const record of source.adds) {
      for (const tag of record.tags) {
        if (this.applyAdd({ element: record.element, tag })) {
          addedTags++;
        }
      }
    }
    let removedTags = 0;
    for (const tag of source.removes || []) {
      if (!this.removes.has(tag)) {
        this.removes.add(tag);
        removedTags++;
      }
    }
    if (source.clock) {
      this.vector.merge(source.clock);
    }
    const own = this.vector.get(this.nodeId);
    if (own > this.counter) {
      this.counter = own;
    }
    return { addedTags, removedTags, size: this.size() };
  }
  deltaSince(remoteClock) {
    const remote = remoteClock instanceof VectorClock ? remoteClock : new VectorClock(remoteClock || {});
    const adds = [];
    for (const record of this.adds.values()) {
      const tags = [];
      for (const tag of record.tags) {
        const parsed = parseDotKey(tag);
        if (parsed.counter > remote.get(parsed.nodeId)) {
          tags.push(tag);
        }
      }
      if (tags.length > 0) {
        adds.push({ element: deepCloneJson(record.element), tags: tags.sort(compareStrings) });
      }
    }
    const removes = [...this.removes].filter((tag) => {
      const parsed = parseDotKey(tag);
      return parsed.counter > remote.get(parsed.nodeId);
    });
    return { adds, removes: removes.sort(compareStrings), clock: this.vector.toJSON() };
  }
  applyDelta(delta) {
    let added = 0;
    for (const record of delta.adds || []) {
      for (const tag of record.tags) {
        if (this.applyAdd({ element: record.element, tag })) {
          added++;
        }
      }
    }
    let removed = 0;
    for (const tag of delta.removes || []) {
      if (!this.removes.has(tag)) {
        this.removes.add(tag);
        removed++;
      }
    }
    if (delta.clock) {
      this.vector.merge(delta.clock);
    }
    return { added, removed, size: this.size() };
  }
  compact(acknowledgedClock) {
    const ack = acknowledgedClock instanceof VectorClock ? acknowledgedClock : new VectorClock(acknowledgedClock || {});
    let removedRecords = 0;
    let removedTags = 0;
    for (const [key, record] of [...this.adds]) {
      const live = [...record.tags].filter((tag) => !this.removes.has(tag));
      if (live.length > 0) {
        continue;
      }
      let allAcked = true;
      for (const tag of record.tags) {
        const parsed = parseDotKey(tag);
        if (parsed.counter > ack.get(parsed.nodeId)) {
          allAcked = false;
          break;
        }
      }
      if (allAcked) {
        for (const tag of record.tags) {
          this.removes.delete(tag);
          removedTags++;
        }
        this.adds.delete(key);
        removedRecords++;
      }
    }
    return { removedRecords, removedTags };
  }
  clone(newNodeId = this.nodeId) {
    const copy = new OrSet(newNodeId);
    copy.counter = newNodeId === this.nodeId ? this.counter : this.vector.get(newNodeId);
    copy.vector = this.vector.clone();
    for (const [key, record] of this.adds) {
      copy.adds.set(key, { element: deepCloneJson(record.element), tags: new Set(record.tags) });
    }
    copy.removes = new Set(this.removes);
    return copy;
  }
  hashHex() {
    return sha256Hex(utf8Encode(stableStringify(this.toJSON())));
  }
  toJSON() {
    const adds = [];
    for (const record of this.adds.values()) {
      adds.push({
        element: deepCloneJson(record.element),
        tags: [...record.tags].sort(compareStrings),
      });
    }
    adds.sort((a, b) => compareStrings(stableStringify(a.element), stableStringify(b.element)));
    return {
      type: "or-set",
      nodeId: this.nodeId,
      counter: this.counter,
      clock: this.vector.toJSON(),
      adds,
      removes: [...this.removes].sort(compareStrings),
    };
  }
  static fromJSON(nodeId, json) {
    const set = new OrSet(nodeId || json.nodeId);
    set.counter = json.nodeId === set.nodeId ? json.counter || 0 : 0;
    set.vector = new VectorClock(json.clock || {});
    if (set.vector.get(set.nodeId) > set.counter) {
      set.counter = set.vector.get(set.nodeId);
    }
    for (const record of json.adds || []) {
      set.adds.set(elementKey(record.element), {
        element: deepCloneJson(record.element),
        tags: new Set(record.tags),
      });
    }
    set.removes = new Set(json.removes || []);
    return set;
  }
}
export class OrMap {
  constructor(nodeId) {
    this.nodeId = assertNodeId(nodeId);
    this.keys = new OrSet(nodeId);
    this.values = new Map();
  }
  set(key, value) {
    const operation = this.keys.add(key);
    if (!this.values.has(key)) {
      this.values.set(key, []);
    }
    this.values.get(key).push({ tag: operation.tag, value: deepCloneJson(value) });
    return operation;
  }
  remove(key) {
    return this.keys.remove(key);
  }
  get(key) {
    if (!this.keys.has(key)) {
      return undefined;
    }
    const live = new Set(this.keys.liveTagsFor(key));
    const candidates = (this.values.get(key) || []).filter((item) => live.has(item.tag));
    if (candidates.length === 0) {
      return undefined;
    }
    candidates.sort((a, b) => compareStrings(a.tag, b.tag));
    return deepCloneJson(candidates[candidates.length - 1].value);
  }
  getAll(key) {
    if (!this.keys.has(key)) {
      return [];
    }
    const live = new Set(this.keys.liveTagsFor(key));
    return (this.values.get(key) || [])
      .filter((item) => live.has(item.tag))
      .map((item) => deepCloneJson(item.value));
  }
  keysList() {
    return this.keys.values().filter((key) => typeof key === "string").sort(compareStrings);
  }
  toObject() {
    const out = {};
    for (const key of this.keysList()) {
      out[key] = this.get(key);
    }
    return out;
  }
  merge(other) {
    const source = other instanceof OrMap ? other.toJSON() : other;
    this.keys.merge(source.keys);
    for (const key of Object.keys(source.values || {})) {
      if (!this.values.has(key)) {
        this.values.set(key, []);
      }
      const existing = new Set(this.values.get(key).map((item) => item.tag));
      for (const item of source.values[key]) {
        if (!existing.has(item.tag)) {
          this.values.get(key).push(deepCloneJson(item));
        }
      }
    }
    return this.toObject();
  }
  clone(newNodeId = this.nodeId) {
    const copy = new OrMap(newNodeId);
    copy.keys = this.keys.clone(newNodeId);
    for (const [key, items] of this.values) {
      copy.values.set(key, deepCloneJson(items));
    }
    return copy;
  }
  toJSON() {
    const values = {};
    for (const key of [...this.values.keys()].sort(compareStrings)) {
      values[key] = deepCloneJson(this.values.get(key));
    }
    return { type: "or-map", nodeId: this.nodeId, keys: this.keys.toJSON(), values };
  }
  static fromJSON(nodeId, json) {
    const map = new OrMap(nodeId || json.nodeId);
    map.keys = OrSet.fromJSON(map.nodeId, json.keys);
    for (const key of Object.keys(json.values || {})) {
      map.values.set(key, deepCloneJson(json.values[key]));
    }
    return map;
  }
}
export class TwoPhaseSet {
  constructor(nodeId) {
    this.nodeId = assertNodeId(nodeId);
    this.added = new Set();
    this.removed = new Set();
  }
  add(element) {
    const key = elementKey(element);
    if (this.removed.has(key)) {
      return false;
    }
    this.added.add(key);
    return true;
  }
  remove(element) {
    const key = elementKey(element);
    this.removed.add(key);
    return true;
  }
  has(element) {
    const key = elementKey(element);
    return this.added.has(key) && !this.removed.has(key);
  }
  values() {
    const out = [];
    for (const key of this.added) {
      if (!this.removed.has(key)) {
        out.push(JSON.parse(key));
      }
    }
    return out.sort((a, b) => compareStrings(stableStringify(a), stableStringify(b)));
  }
  merge(other) {
    const source = other instanceof TwoPhaseSet ? other.toJSON() : other;
    for (const key of source.added || []) {
      this.added.add(key);
    }
    for (const key of source.removed || []) {
      this.removed.add(key);
    }
    return this.values();
  }
  toJSON() {
    return {
      type: "two-phase-set",
      nodeId: this.nodeId,
      added: [...this.added].sort(compareStrings),
      removed: [...this.removed].sort(compareStrings),
    };
  }
  static fromJSON(nodeId, json) {
    const set = new TwoPhaseSet(nodeId || json.nodeId);
    set.added = new Set(json.added || []);
    set.removed = new Set(json.removed || []);
    return set;
  }
}
