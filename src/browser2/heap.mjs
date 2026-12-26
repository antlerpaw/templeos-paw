import { PawObject, isPawObject } from './values.mjs';
export class Heap {
  constructor() {
    this.objects = new Set();
    this.nextId = 1;
    this.totalAllocated = 0;
    this.totalCollected = 0;
    this.collections = 0;
    this.finalizers = new Map();
    this.explicitRoots = new Set();
    this.lastCollection = null;
  }
  alloc(kind = 'object', proto = null) {
    const obj = new PawObject(this.nextId, kind, proto);
    this.nextId += 1;
    this.objects.add(obj);
    this.totalAllocated += 1;
    return obj;
  }
  allocObject(proto = null) {
    return this.alloc('object', proto);
  }
  allocArray(elements = [], proto = null) {
    const obj = this.alloc('array', proto);
    obj.elements = elements.slice();
    return obj;
  }
  allocFunction(proto = null) {
    return this.alloc('function', proto);
  }
  size() {
    return this.objects.size;
  }
  addRoot(value) {
    if (isPawObject(value)) this.explicitRoots.add(value);
    return value;
  }
  removeRoot(value) {
    this.explicitRoots.delete(value);
  }
  registerFinalizer(obj, callback) {
    if (!isPawObject(obj) || typeof callback !== 'function') return false;
    if (!this.finalizers.has(obj)) this.finalizers.set(obj, []);
    this.finalizers.get(obj).push(callback);
    return true;
  }
  unregisterFinalizer(obj, callback) {
    const list = this.finalizers.get(obj);
    if (!list) return false;
    const index = list.indexOf(callback);
    if (index < 0) return false;
    list.splice(index, 1);
    if (list.length === 0) this.finalizers.delete(obj);
    return true;
  }
  collect(roots = []) {
    const started = Date.now();
    for (const obj of this.objects) obj.marked = false;
    const worklist = [];
    const visitedEnvs = new Set();
    const push = (value) => {
      if (isPawObject(value) && !value.marked) {
        value.marked = true;
        worklist.push(value);
      }
    };
    const pushEnv = (env) => {
      let current = env;
      while (current && !visitedEnvs.has(current)) {
        visitedEnvs.add(current);
        for (const binding of current.bindings.values()) {
          if (binding.initialized && !binding.getter) push(binding.value);
        }
        if (current.hasThis) push(current.thisValue);
        push(current.homeObject);
        if (current.superInfo) {
          push(current.superInfo.superClass);
          push(current.superInfo.thisValue);
        }
        current = current.parent;
      }
    };
    for (const root of roots) {
      if (root && typeof root === 'object' && root.bindings instanceof Map) pushEnv(root);
      else push(root);
    }
    for (const root of this.explicitRoots) push(root);
    while (worklist.length > 0) {
      const obj = worklist.pop();
      push(obj.proto);
      for (const [key, desc] of obj.props) {
        push(key);
        if (desc.accessor) {
          push(desc.get);
          push(desc.set);
        } else {
          push(desc.value);
        }
      }
      if (obj.elements) {
        for (const el of obj.elements) push(el);
      }
      this.markSlots(obj, push, pushEnv);
    }
    let kept = 0;
    let freed = 0;
    const dead = [];
    for (const obj of [...this.objects]) {
      if (obj.marked) {
        kept += 1;
        obj.marked = false;
      } else {
        freed += 1;
        dead.push(obj);
        this.objects.delete(obj);
      }
    }
    this.totalCollected += freed;
    this.collections += 1;
    for (const obj of dead) {
      const callbacks = this.finalizers.get(obj);
      if (callbacks) {
        this.finalizers.delete(obj);
        for (const callback of callbacks) {
          try {
            callback(obj);
          } catch {
            void 0;
          }
        }
      }
    }
    this.lastCollection = {
      kept,
      freed,
      heapSize: this.objects.size,
      durationMs: Date.now() - started,
      collection: this.collections,
    };
    return this.lastCollection;
  }
  markSlots(obj, push, pushEnv) {
    const slots = obj.slots || {};
    if (slots.env) pushEnv(slots.env);
    if (slots.boundThis !== undefined) push(slots.boundThis);
    if (slots.boundTarget) push(slots.boundTarget);
    if (Array.isArray(slots.boundArgs)) {
      for (const arg of slots.boundArgs) push(arg);
    }
    if (slots.superClass) push(slots.superClass);
    if (slots.homeObject) push(slots.homeObject);
    if (slots.cause !== undefined) push(slots.cause);
    if (slots.entries instanceof Map) {
      for (const [key, value] of slots.entries) {
        push(key);
        push(value);
      }
    }
    if (slots.entries instanceof Set) {
      for (const value of slots.entries) push(value);
    }
    if (slots.state && 'value' in slots) push(slots.value);
    if (Array.isArray(slots.reactions)) {
      for (const reaction of slots.reactions) {
        push(reaction.onFulfilled);
        push(reaction.onRejected);
        push(reaction.resolve);
        push(reaction.reject);
      }
    }
    if (Array.isArray(slots.instanceFields)) {
      for (const field of slots.instanceFields) push(field.initializer);
    }
    if (slots.namespaceEnv) pushEnv(slots.namespaceEnv);
    if (slots.iteratorTarget) push(slots.iteratorTarget);
    if (Array.isArray(slots.iteratorItems)) {
      for (const item of slots.iteratorItems) push(item);
    }
  }
  stats() {
    const byKind = {};
    for (const obj of this.objects) {
      byKind[obj.kind] = (byKind[obj.kind] || 0) + 1;
    }
    return {
      heapSize: this.objects.size,
      totalAllocated: this.totalAllocated,
      totalCollected: this.totalCollected,
      collections: this.collections,
      explicitRoots: this.explicitRoots.size,
      byKind,
      lastCollection: this.lastCollection,
    };
  }
  census(limit = 20) {
    const rows = [];
    for (const obj of this.objects) {
      rows.push({ id: obj.id, kind: obj.kind, props: obj.props.size, elements: obj.elements ? obj.elements.length : 0 });
      if (rows.length >= limit) break;
    }
    return rows;
  }
  findById(id) {
    for (const obj of this.objects) {
      if (obj.id === id) return obj;
    }
    return null;
  }
  clear() {
    const count = this.objects.size;
    this.objects.clear();
    this.finalizers.clear();
    this.explicitRoots.clear();
    return count;
  }
}
export function estimateObjectSize(obj) {
  if (!isPawObject(obj)) return 8;
  let size = 56;
  size += obj.props.size * 32;
  if (obj.elements) size += obj.elements.length * 8;
  if (obj.slots && obj.slots.entries) size += obj.slots.entries.size * 40;
  if (typeof obj.slots.primitive === 'string') size += obj.slots.primitive.length * 2;
  return size;
}
export function heapFootprint(heap) {
  let bytes = 0;
  for (const obj of heap.objects) bytes += estimateObjectSize(obj);
  return { objects: heap.objects.size, estimatedBytes: bytes };
}
