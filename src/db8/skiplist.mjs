const MAX_LEVEL = 32;
const BRANCHING = 4;
class SkipNode {
  constructor(entry, level) {
    this.entry = entry;
    this.forward = new Array(level).fill(null);
  }
  get level() {
    return this.forward.length;
  }
}
export class SkipList {
  #head = new SkipNode(null, MAX_LEVEL);
  #compare;
  #random;
  #height = 1;
  #size = 0;
  constructor(compare, random = Math.random) {
    if (typeof compare !== "function") throw new TypeError("compare must be a function");
    this.#compare = compare;
    this.#random = random;
  }
  get size() {
    return this.#size;
  }
  get height() {
    return this.#height;
  }
  get isEmpty() {
    return this.#size === 0;
  }
  #randomLevel() {
    let level = 1;
    while (level < MAX_LEVEL && this.#random() * BRANCHING < 1) {
      level++;
    }
    return level;
  }
  #predecessors(entry) {
    const update = new Array(MAX_LEVEL).fill(null);
    let node = this.#head;
    for (let level = this.#height - 1; level >= 0; level--) {
      let next = node.forward[level];
      while (next !== null && this.#compare(next.entry, entry) < 0) {
        node = next;
        next = node.forward[level];
      }
      update[level] = node;
    }
    return update;
  }
  insert(entry) {
    const update = this.#predecessors(entry);
    const candidate = update[0].forward[0];
    if (candidate !== null && this.#compare(candidate.entry, entry) === 0) {
      const replaced = candidate.entry;
      candidate.entry = entry;
      return replaced;
    }
    const level = this.#randomLevel();
    if (level > this.#height) {
      for (let i = this.#height; i < level; i++) {
        update[i] = this.#head;
      }
      this.#height = level;
    }
    const node = new SkipNode(entry, level);
    for (let i = 0; i < level; i++) {
      node.forward[i] = update[i].forward[i];
      update[i].forward[i] = node;
    }
    this.#size++;
    return undefined;
  }
  find(entry) {
    let node = this.#head;
    for (let level = this.#height - 1; level >= 0; level--) {
      let next = node.forward[level];
      while (next !== null && this.#compare(next.entry, entry) < 0) {
        node = next;
        next = node.forward[level];
      }
    }
    const candidate = node.forward[0];
    if (candidate !== null && this.#compare(candidate.entry, entry) === 0) {
      return candidate.entry;
    }
    return undefined;
  }
  contains(entry) {
    return this.find(entry) !== undefined;
  }
  lowerBound(entry) {
    let node = this.#head;
    for (let level = this.#height - 1; level >= 0; level--) {
      let next = node.forward[level];
      while (next !== null && this.#compare(next.entry, entry) < 0) {
        node = next;
        next = node.forward[level];
      }
    }
    return node.forward[0]?.entry;
  }
  upperBound(entry) {
    let node = this.#head;
    for (let level = this.#height - 1; level >= 0; level--) {
      let next = node.forward[level];
      while (next !== null && this.#compare(next.entry, entry) <= 0) {
        node = next;
        next = node.forward[level];
      }
    }
    return node.forward[0]?.entry;
  }
  delete(entry) {
    const update = this.#predecessors(entry);
    const candidate = update[0].forward[0];
    if (candidate === null || this.#compare(candidate.entry, entry) !== 0) {
      return false;
    }
    for (let level = 0; level < candidate.level; level++) {
      if (update[level].forward[level] === candidate) {
        update[level].forward[level] = candidate.forward[level];
      }
    }
    while (this.#height > 1 && this.#head.forward[this.#height - 1] === null) {
      this.#height--;
    }
    this.#size--;
    return true;
  }
  first() {
    return this.#head.forward[0]?.entry;
  }
  last() {
    let node = this.#head;
    for (let level = this.#height - 1; level >= 0; level--) {
      while (node.forward[level] !== null) {
        node = node.forward[level];
      }
    }
    return node === this.#head ? undefined : node.entry;
  }
  clear() {
    this.#head = new SkipNode(null, MAX_LEVEL);
    this.#height = 1;
    this.#size = 0;
  }
  *entriesFrom(entry) {
    let node;
    if (entry === undefined) {
      node = this.#head.forward[0];
    } else {
      const update = this.#predecessors(entry);
      node = update[0].forward[0];
    }
    while (node !== null) {
      yield node.entry;
      node = node.forward[0];
    }
  }
  *entries() {
    yield* this.entriesFrom(undefined);
  }
  toArray() {
    return [...this.entries()];
  }
  levelHistogram() {
    const histogram = new Array(this.#height).fill(0);
    let node = this.#head.forward[0];
    while (node !== null) {
      histogram[node.level - 1]++;
      node = node.forward[0];
    }
    return histogram;
  }
  validate() {
    let previous = null;
    let counted = 0;
    let node = this.#head.forward[0];
    while (node !== null) {
      if (previous !== null && this.#compare(previous, node.entry) >= 0) {
        throw new Error("skiplist ordering violated at level 0");
      }
      for (let level = 0; level < node.level; level++) {
        const next = node.forward[level];
        if (next !== null && this.#compare(node.entry, next.entry) >= 0) {
          throw new Error(`skiplist ordering violated at level ${level}`);
        }
      }
      previous = node.entry;
      counted++;
      node = node.forward[0];
    }
    if (counted !== this.#size) {
      throw new Error(`skiplist size mismatch: counted ${counted}, stored ${this.#size}`);
    }
    return true;
  }
  iterator(entry) {
    const generator = this.entriesFrom(entry);
    let current = generator.next();
    return {
      valid: () => !current.done,
      entry: () => (current.done ? undefined : current.value),
      next: () => {
        current = generator.next();
        return !current.done;
      },
    };
  }
}
