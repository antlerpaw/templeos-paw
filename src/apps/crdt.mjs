import { deepClone, stableStringify } from '../stdlib/json.mjs';
import { crc32 } from '../kernel/checksum.mjs';

export class CrdtError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CrdtError';
  }
}

export class VectorClock {
  constructor(entries = {}) {
    this.entries = { ...entries };
  }
  get(actor) {
    return this.entries[actor] || 0;
  }
  increment(actor) {
    this.entries[actor] = this.get(actor) + 1;
    return this.entries[actor];
  }
  set(actor, value) {
    if (value > this.get(actor)) this.entries[actor] = value;
  }
  merge(other) {
    const o = other instanceof VectorClock ? other.entries : other;
    for (const [actor, value] of Object.entries(o)) this.set(actor, value);
    return this;
  }
  clone() {
    return new VectorClock(this.entries);
  }
  compare(other) {
    const o = other instanceof VectorClock ? other.entries : other;
    const actors = new Set([...Object.keys(this.entries), ...Object.keys(o)]);
    let less = false;
    let greater = false;
    for (const actor of actors) {
      const a = this.get(actor);
      const b = o[actor] || 0;
      if (a < b) less = true;
      if (a > b) greater = true;
    }
    if (less && greater) return 'concurrent';
    if (less) return 'before';
    if (greater) return 'after';
    return 'equal';
  }
  happensBefore(other) {
    return this.compare(other) === 'before';
  }
  concurrentWith(other) {
    return this.compare(other) === 'concurrent';
  }
  dominates(other) {
    const c = this.compare(other);
    return c === 'after' || c === 'equal';
  }
  toJSON() {
    return { ...this.entries };
  }
  static fromJSON(data) {
    return new VectorClock(data || {});
  }
}

function compareStamp(a, b) {
  if (a.counter !== b.counter) return a.counter - b.counter;
  if (a.actor === b.actor) return 0;
  return a.actor < b.actor ? -1 : 1;
}

export class LWWRegister {
  constructor(actorId, initialValue = null) {
    this.actorId = actorId;
    this.value = initialValue;
    this.stamp = { counter: 0, actor: '' };
    this.clock = 0;
  }
  set(value, nowCounter = null) {
    this.clock = nowCounter === null ? this.clock + 1 : Math.max(this.clock + 1, nowCounter);
    this.value = deepClone(value);
    this.stamp = { counter: this.clock, actor: this.actorId };
    return { type: 'lww-set', value: deepClone(value), stamp: { ...this.stamp } };
  }
  apply(op) {
    if (compareStamp(op.stamp, this.stamp) > 0) {
      this.value = deepClone(op.value);
      this.stamp = { ...op.stamp };
      this.clock = Math.max(this.clock, op.stamp.counter);
      return true;
    }
    this.clock = Math.max(this.clock, op.stamp.counter);
    return false;
  }
  merge(other) {
    return this.apply({ value: other.value, stamp: other.stamp });
  }
  get() {
    return deepClone(this.value);
  }
  serialize() {
    return { value: deepClone(this.value), stamp: { ...this.stamp }, clock: this.clock };
  }
  static deserialize(actorId, data) {
    const reg = new LWWRegister(actorId, data.value);
    reg.stamp = { ...data.stamp };
    reg.clock = data.clock;
    return reg;
  }
}

export class GCounter {
  constructor(actorId) {
    this.actorId = actorId;
    this.counts = {};
  }
  increment(by = 1) {
    if (by <= 0) throw new CrdtError('GCounter only grows');
    this.counts[this.actorId] = (this.counts[this.actorId] || 0) + by;
    return this.value();
  }
  value() {
    return Object.values(this.counts).reduce((s, v) => s + v, 0);
  }
  merge(other) {
    for (const [actor, count] of Object.entries(other.counts)) {
      this.counts[actor] = Math.max(this.counts[actor] || 0, count);
    }
    return this;
  }
  serialize() {
    return { counts: { ...this.counts } };
  }
  static deserialize(actorId, data) {
    const counter = new GCounter(actorId);
    counter.counts = { ...data.counts };
    return counter;
  }
}

export class PNCounter {
  constructor(actorId) {
    this.positive = new GCounter(actorId);
    this.negative = new GCounter(actorId);
  }
  increment(by = 1) {
    if (by >= 0) this.positive.increment(by || 1);
    else this.negative.increment(-by);
    return this.value();
  }
  decrement(by = 1) {
    return this.increment(-by);
  }
  value() {
    return this.positive.value() - this.negative.value();
  }
  merge(other) {
    this.positive.merge(other.positive);
    this.negative.merge(other.negative);
    return this;
  }
  serialize() {
    return { p: this.positive.serialize(), n: this.negative.serialize() };
  }
  static deserialize(actorId, data) {
    const counter = new PNCounter(actorId);
    counter.positive = GCounter.deserialize(actorId, data.p);
    counter.negative = GCounter.deserialize(actorId, data.n);
    return counter;
  }
}

function elementKey(value) {
  return stableStringify(value);
}

export class ORSet {
  constructor(actorId) {
    this.actorId = actorId;
    this.counter = 0;
    this.adds = new Map();
    this.removedTags = new Set();
  }
  add(value) {
    this.counter += 1;
    const tag = `${this.actorId}:${this.counter}`;
    const key = elementKey(value);
    if (!this.adds.has(key)) this.adds.set(key, { value: deepClone(value), tags: new Set() });
    this.adds.get(key).tags.add(tag);
    return { type: 'orset-add', value: deepClone(value), tag };
  }
  remove(value) {
    const key = elementKey(value);
    const entry = this.adds.get(key);
    const tags = entry ? [...entry.tags] : [];
    for (const tag of tags) this.removedTags.add(tag);
    return { type: 'orset-remove', value: deepClone(value), tags };
  }
  apply(op) {
    if (op.type === 'orset-add') {
      const key = elementKey(op.value);
      if (!this.adds.has(key)) this.adds.set(key, { value: deepClone(op.value), tags: new Set() });
      const before = this.adds.get(key).tags.size;
      this.adds.get(key).tags.add(op.tag);
      const [actor, counter] = splitTag(op.tag);
      if (actor === this.actorId) this.counter = Math.max(this.counter, counter);
      return this.adds.get(key).tags.size !== before;
    }
    if (op.type === 'orset-remove') {
      let changed = false;
      for (const tag of op.tags) {
        if (!this.removedTags.has(tag)) changed = true;
        this.removedTags.add(tag);
      }
      return changed;
    }
    throw new CrdtError(`unknown ORSet op ${op.type}`);
  }
  has(value) {
    const entry = this.adds.get(elementKey(value));
    if (!entry) return false;
    return [...entry.tags].some((tag) => !this.removedTags.has(tag));
  }
  values() {
    const out = [];
    for (const entry of this.adds.values()) {
      if ([...entry.tags].some((tag) => !this.removedTags.has(tag))) {
        out.push(deepClone(entry.value));
      }
    }
    out.sort((a, b) => (elementKey(a) < elementKey(b) ? -1 : 1));
    return out;
  }
  merge(other) {
    for (const entry of other.adds.values()) {
      for (const tag of entry.tags) this.apply({ type: 'orset-add', value: entry.value, tag });
    }
    for (const tag of other.removedTags) this.removedTags.add(tag);
    this.counter = Math.max(this.counter, other.counter);
    return this;
  }
  serialize() {
    return {
      counter: this.counter,
      adds: [...this.adds.values()].map((e) => ({ value: e.value, tags: [...e.tags] })),
      removedTags: [...this.removedTags],
    };
  }
  static deserialize(actorId, data) {
    const set = new ORSet(actorId);
    set.counter = data.counter;
    for (const entry of data.adds) {
      set.adds.set(elementKey(entry.value), {
        value: deepClone(entry.value),
        tags: new Set(entry.tags),
      });
    }
    set.removedTags = new Set(data.removedTags);
    return set;
  }
}

function splitTag(tag) {
  const idx = tag.lastIndexOf(':');
  return [tag.slice(0, idx), Number(tag.slice(idx + 1))];
}

function compareNodeId(a, b) {
  const [actorA, counterA] = splitTag(a);
  const [actorB, counterB] = splitTag(b);
  if (counterA !== counterB) return counterA - counterB;
  if (actorA === actorB) return 0;
  return actorA < actorB ? -1 : 1;
}

export class RGAText {
  constructor(actorId) {
    this.actorId = actorId;
    this.counter = 0;
    this.nodes = new Map();
    this.pendingDeletes = new Set();
  }
  insert(index, text) {
    const visible = this.visibleNodes();
    if (index < 0 || index > visible.length) throw new CrdtError('insert index out of range');
    let parent = index === 0 ? null : visible[index - 1].id;
    const ops = [];
    for (const char of [...text]) {
      this.counter += 1;
      const id = `${this.actorId}:${this.counter}`;
      const node = { id, parent, char, deleted: false };
      this.nodes.set(id, node);
      ops.push({ type: 'rga-insert', node: { ...node } });
      parent = id;
    }
    return ops;
  }
  append(text) {
    return this.insert(this.visibleNodes().length, text);
  }
  delete(index, count = 1) {
    const visible = this.visibleNodes();
    if (index < 0 || index + count > visible.length) {
      throw new CrdtError('delete index out of range');
    }
    const ops = [];
    for (let i = 0; i < count; i += 1) {
      const node = visible[index + i];
      node.deleted = true;
      ops.push({ type: 'rga-delete', id: node.id });
    }
    return ops;
  }
  apply(op) {
    if (op.type === 'rga-insert') {
      if (this.nodes.has(op.node.id)) return false;
      const node = { ...op.node };
      if (this.pendingDeletes.has(node.id)) {
        node.deleted = true;
        this.pendingDeletes.delete(node.id);
      }
      this.nodes.set(node.id, node);
      const [actor, counter] = splitTag(node.id);
      if (actor === this.actorId) this.counter = Math.max(this.counter, counter);
      return true;
    }
    if (op.type === 'rga-delete') {
      const node = this.nodes.get(op.id);
      if (!node) {
        this.pendingDeletes.add(op.id);
        return true;
      }
      if (node.deleted) return false;
      node.deleted = true;
      return true;
    }
    throw new CrdtError(`unknown RGA op ${op.type}`);
  }
  orderedNodes() {
    const children = new Map();
    for (const node of this.nodes.values()) {
      const parent = node.parent && this.nodes.has(node.parent) ? node.parent : null;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(node);
    }
    for (const list of children.values()) {
      list.sort((a, b) => compareNodeId(b.id, a.id));
    }
    const out = [];
    const walk = (parent) => {
      for (const node of children.get(parent) || []) {
        out.push(node);
        walk(node.id);
      }
    };
    walk(null);
    return out;
  }
  visibleNodes() {
    return this.orderedNodes().filter((n) => !n.deleted);
  }
  toString() {
    return this.visibleNodes().map((n) => n.char).join('');
  }
  get length() {
    return this.visibleNodes().length;
  }
  merge(other) {
    for (const node of other.nodes.values()) {
      const existing = this.nodes.get(node.id);
      if (!existing) this.apply({ type: 'rga-insert', node });
      if (node.deleted) this.apply({ type: 'rga-delete', id: node.id });
    }
    for (const id of other.pendingDeletes) this.apply({ type: 'rga-delete', id });
    this.counter = Math.max(this.counter, other.counter);
    return this;
  }
  compact(acknowledged) {
    let removed = 0;
    for (const [id, node] of [...this.nodes]) {
      if (!node.deleted) continue;
      const [actor, counter] = splitTag(id);
      if ((acknowledged[actor] || 0) < counter) continue;
      const hasChildren = [...this.nodes.values()].some((n) => n.parent === id);
      if (hasChildren) continue;
      this.nodes.delete(id);
      removed += 1;
    }
    return removed;
  }
  serialize() {
    return {
      counter: this.counter,
      nodes: [...this.nodes.values()].map((n) => ({ ...n })),
      pendingDeletes: [...this.pendingDeletes],
    };
  }
  static deserialize(actorId, data) {
    const text = new RGAText(actorId);
    text.counter = data.counter;
    for (const node of data.nodes) text.nodes.set(node.id, { ...node });
    text.pendingDeletes = new Set(data.pendingDeletes || []);
    return text;
  }
}

export class LWWMap {
  constructor(actorId) {
    this.actorId = actorId;
    this.entries = new Map();
  }
  set(key, value) {
    if (!this.entries.has(key)) this.entries.set(key, new LWWRegister(this.actorId));
    return { type: 'lwwmap-set', key, op: this.entries.get(key).set(value) };
  }
  delete(key) {
    return this.set(key, null);
  }
  get(key) {
    const reg = this.entries.get(key);
    return reg ? reg.get() : null;
  }
  apply(op) {
    if (!this.entries.has(op.key)) this.entries.set(op.key, new LWWRegister(this.actorId));
    return this.entries.get(op.key).apply(op.op);
  }
  toObject() {
    const out = {};
    for (const [key, reg] of [...this.entries.entries()].sort()) {
      if (reg.get() !== null) out[key] = reg.get();
    }
    return out;
  }
  merge(other) {
    for (const [key, reg] of other.entries) {
      if (!this.entries.has(key)) this.entries.set(key, new LWWRegister(this.actorId));
      this.entries.get(key).merge(reg);
    }
    return this;
  }
  serialize() {
    return {
      entries: [...this.entries.entries()].map(([k, r]) => [k, r.serialize()]),
    };
  }
  static deserialize(actorId, data) {
    const map = new LWWMap(actorId);
    for (const [key, regData] of data.entries) {
      map.entries.set(key, LWWRegister.deserialize(actorId, regData));
    }
    return map;
  }
}

export class NoteDoc {
  constructor(actorId, noteId = 'note-1') {
    this.actorId = actorId;
    this.noteId = noteId;
    this.title = new LWWRegister(actorId, '');
    this.body = new RGAText(actorId);
    this.tags = new ORSet(actorId);
    this.meta = new LWWMap(actorId);
    this.clock = new VectorClock();
    this.opLog = [];
    this.seenOps = new Set();
  }
  record(op) {
    const seq = this.clock.increment(this.actorId);
    const envelope = {
      id: `${this.actorId}@${seq}`,
      actor: this.actorId,
      seq,
      clock: this.clock.toJSON(),
      op,
    };
    this.opLog.push(envelope);
    this.seenOps.add(envelope.id);
    return envelope;
  }
  setTitle(title) {
    return this.record({ kind: 'title', op: this.title.set(title) });
  }
  insertText(index, text) {
    return this.body.insert(index, text).map((op) => this.record({ kind: 'body', op }));
  }
  appendText(text) {
    return this.insertText(this.body.length, text);
  }
  deleteText(index, count = 1) {
    return this.body.delete(index, count).map((op) => this.record({ kind: 'body', op }));
  }
  addTag(tag) {
    return this.record({ kind: 'tags', op: this.tags.add(tag) });
  }
  removeTag(tag) {
    return this.record({ kind: 'tags', op: this.tags.remove(tag) });
  }
  setMeta(key, value) {
    return this.record({ kind: 'meta', op: this.meta.set(key, value) });
  }
  applyRemote(envelope) {
    if (this.seenOps.has(envelope.id)) return false;
    this.seenOps.add(envelope.id);
    this.opLog.push(envelope);
    this.clock.merge(envelope.clock);
    const { kind, op } = envelope.op;
    if (kind === 'title') this.title.apply(op);
    else if (kind === 'body') this.body.apply(op);
    else if (kind === 'tags') this.tags.apply(op);
    else if (kind === 'meta') this.meta.apply(op);
    else throw new CrdtError(`unknown note op kind ${kind}`);
    return true;
  }
  applyRemoteBatch(envelopes) {
    let applied = 0;
    for (const envelope of envelopes) {
      if (this.applyRemote(envelope)) applied += 1;
    }
    return applied;
  }
  opsSince(remoteClock) {
    const clock = remoteClock instanceof VectorClock
      ? remoteClock : VectorClock.fromJSON(remoteClock);
    return this.opLog.filter((env) => env.seq > clock.get(env.actor));
  }
  merge(other) {
    this.title.merge(other.title);
    this.body.merge(other.body);
    this.tags.merge(other.tags);
    this.meta.merge(other.meta);
    this.clock.merge(other.clock);
    for (const envelope of other.opLog) {
      if (!this.seenOps.has(envelope.id)) {
        this.seenOps.add(envelope.id);
        this.opLog.push(envelope);
      }
    }
    return this;
  }
  syncWith(other) {
    const mineForOther = this.opsSince(other.clock);
    const theirsForMe = other.opsSince(this.clock);
    other.applyRemoteBatch(mineForOther);
    this.applyRemoteBatch(theirsForMe);
    this.merge(other);
    other.merge(this);
    return { sent: mineForOther.length, received: theirsForMe.length };
  }
  snapshot() {
    return {
      noteId: this.noteId,
      title: this.title.get(),
      body: this.body.toString(),
      tags: this.tags.values(),
      meta: this.meta.toObject(),
      clock: this.clock.toJSON(),
    };
  }
  digest() {
    const snap = this.snapshot();
    delete snap.clock;
    return crc32(stableStringify(snap)).toString(16);
  }
  serialize() {
    return JSON.stringify({
      magic: 'PAWNOTE1',
      actorId: this.actorId,
      noteId: this.noteId,
      title: this.title.serialize(),
      body: this.body.serialize(),
      tags: this.tags.serialize(),
      meta: this.meta.serialize(),
      clock: this.clock.toJSON(),
      opLog: this.opLog,
    });
  }
  static deserialize(text, actorId = null) {
    const data = JSON.parse(text);
    if (data.magic !== 'PAWNOTE1') throw new CrdtError('bad note magic');
    const doc = new NoteDoc(actorId || data.actorId, data.noteId);
    doc.title = LWWRegister.deserialize(doc.actorId, data.title);
    doc.body = RGAText.deserialize(doc.actorId, data.body);
    doc.tags = ORSet.deserialize(doc.actorId, data.tags);
    doc.meta = LWWMap.deserialize(doc.actorId, data.meta);
    doc.clock = VectorClock.fromJSON(data.clock);
    doc.opLog = data.opLog || [];
    doc.seenOps = new Set(doc.opLog.map((env) => env.id));
    return doc;
  }
  fork(newActorId) {
    const copy = NoteDoc.deserialize(this.serialize(), newActorId);
    copy.title.actorId = newActorId;
    copy.body.actorId = newActorId;
    copy.tags.actorId = newActorId;
    copy.meta.actorId = newActorId;
    for (const reg of copy.meta.entries.values()) reg.actorId = newActorId;
    return copy;
  }
}

export function syncReplicas(a, b) {
  return a.syncWith(b);
}

export function mergeAll(docs) {
  if (docs.length === 0) throw new CrdtError('mergeAll needs docs');
  const result = docs[0].fork(docs[0].actorId);
  for (let i = 1; i < docs.length; i += 1) result.merge(docs[i]);
  return result;
}
