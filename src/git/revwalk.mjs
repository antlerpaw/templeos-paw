import { assertOid } from './hash.mjs';
import { parseCommit, parseTag } from './objects.mjs';

export function readCommit(store, oid) {
  let current = assertOid(oid);
  const seen = new Set();
  while (true) {
    if (seen.has(current)) throw new Error(`tag cycle at ${current}`);
    seen.add(current);
    const object = store.read(current);
    if (object.type === 'commit') return { oid: current, commit: parseCommit(object.payload) };
    if (object.type === 'tag') {
      current = parseTag(object.payload).object;
      continue;
    }
    throw new Error(`object ${current} is a ${object.type}, not a commit`);
  }
}

export function commitParents(store, oid) {
  return readCommit(store, oid).commit.parents;
}

export function ancestors(store, start, options = {}) {
  const result = new Set();
  const queue = [readCommit(store, start).oid];
  while (queue.length > 0) {
    const oid = queue.shift();
    if (result.has(oid)) continue;
    result.add(oid);
    const { commit } = readCommit(store, oid);
    const parents = options.firstParent ? commit.parents.slice(0, 1) : commit.parents;
    for (const parent of parents) if (!result.has(parent)) queue.push(parent);
    if (options.maxCount !== undefined && result.size >= options.maxCount) break;
  }
  return result;
}

export function isAncestor(store, ancestor, descendant) {
  const target = readCommit(store, ancestor).oid;
  const start = readCommit(store, descendant).oid;
  if (target === start) return true;
  const seen = new Set();
  const queue = [start];
  while (queue.length > 0) {
    const oid = queue.shift();
    if (seen.has(oid)) continue;
    seen.add(oid);
    for (const parent of commitParents(store, oid)) {
      if (parent === target) return true;
      if (!seen.has(parent)) queue.push(parent);
    }
  }
  return false;
}

export function generation(store, oid, cache = new Map()) {
  const resolved = readCommit(store, oid).oid;
  if (cache.has(resolved)) return cache.get(resolved);
  cache.set(resolved, 0);
  const parents = commitParents(store, resolved);
  const value = parents.length === 0 ? 1 : 1 + Math.max(...parents.map((parent) => generation(store, parent, cache)));
  cache.set(resolved, value);
  return value;
}

export function mergeBases(store, a, b) {
  const ancestorsA = ancestors(store, a);
  const ancestorsB = ancestors(store, b);
  const common = [...ancestorsA].filter((oid) => ancestorsB.has(oid));
  if (common.length === 0) return [];
  const cache = new Map();
  const sorted = common.sort((x, y) => generation(store, y, cache) - generation(store, x, cache));
  const best = [];
  for (const candidate of sorted) {
    if (best.some((chosen) => isAncestor(store, candidate, chosen))) continue;
    best.push(candidate);
  }
  return best;
}

export function mergeBase(store, a, b) {
  const bases = mergeBases(store, a, b);
  return bases.length === 0 ? null : bases[0];
}

export class RevWalk {
  constructor(store) {
    this.store = store;
    this.starts = [];
    this.excluded = new Set();
    this.firstParentOnly = false;
    this.maxCountValue = Infinity;
    this.skipCount = 0;
    this.sinceTimestamp = null;
    this.untilTimestamp = null;
    this.authorPattern = null;
    this.grepPattern = null;
    this.sortMode = 'date';
  }

  push(oid) {
    this.starts.push(readCommit(this.store, oid).oid);
    return this;
  }

  hide(oid) {
    for (const ancestor of ancestors(this.store, oid)) this.excluded.add(ancestor);
    return this;
  }

  firstParent(value = true) {
    this.firstParentOnly = value;
    return this;
  }

  maxCount(value) {
    this.maxCountValue = value;
    return this;
  }

  skip(value) {
    this.skipCount = value;
    return this;
  }

  since(timestamp) {
    this.sinceTimestamp = typeof timestamp === 'number' ? timestamp : Math.floor(new Date(timestamp).getTime() / 1000);
    return this;
  }

  until(timestamp) {
    this.untilTimestamp = typeof timestamp === 'number' ? timestamp : Math.floor(new Date(timestamp).getTime() / 1000);
    return this;
  }

  author(pattern) {
    this.authorPattern = pattern instanceof RegExp ? pattern : new RegExp(pattern, 'i');
    return this;
  }

  grep(pattern) {
    this.grepPattern = pattern instanceof RegExp ? pattern : new RegExp(pattern, 'i');
    return this;
  }

  sort(mode) {
    if (!['date', 'topo', 'none'].includes(mode)) throw new TypeError(`invalid revwalk sort: ${mode}`);
    this.sortMode = mode;
    return this;
  }

  #matches(commit) {
    if (this.sinceTimestamp !== null && commit.committer.timestamp < this.sinceTimestamp) return false;
    if (this.untilTimestamp !== null && commit.committer.timestamp > this.untilTimestamp) return false;
    if (this.authorPattern && !this.authorPattern.test(`${commit.author.name} <${commit.author.email}>`)) return false;
    if (this.grepPattern && !this.grepPattern.test(commit.message)) return false;
    return true;
  }

  list() {
    const seen = new Set();
    const queue = [];
    const enqueue = (oid) => {
      if (seen.has(oid) || this.excluded.has(oid)) return;
      seen.add(oid);
      const { commit } = readCommit(this.store, oid);
      queue.push({ oid, commit });
    };
    for (const start of this.starts) enqueue(start);
    const collected = [];
    while (queue.length > 0) {
      if (this.sortMode === 'date') queue.sort((a, b) => b.commit.committer.timestamp - a.commit.committer.timestamp);
      else if (this.sortMode === 'topo') {
        const cache = new Map();
        queue.sort((a, b) => generation(this.store, b.oid, cache) - generation(this.store, a.oid, cache));
      }
      const current = queue.shift();
      if (this.#matches(current.commit)) collected.push(current);
      const parents = this.firstParentOnly ? current.commit.parents.slice(0, 1) : current.commit.parents;
      for (const parent of parents) enqueue(parent);
    }
    return collected.slice(this.skipCount, this.skipCount + this.maxCountValue);
  }

  oids() {
    return this.list().map((entry) => entry.oid);
  }

  count() {
    return this.list().length;
  }

  [Symbol.iterator]() {
    return this.list()[Symbol.iterator]();
  }
}

export function revList(store, starts, options = {}) {
  const walk = new RevWalk(store);
  for (const start of Array.isArray(starts) ? starts : [starts]) walk.push(start);
  for (const excluded of options.exclude ?? []) walk.hide(excluded);
  if (options.firstParent) walk.firstParent();
  if (options.maxCount !== undefined) walk.maxCount(options.maxCount);
  if (options.skip !== undefined) walk.skip(options.skip);
  if (options.since !== undefined) walk.since(options.since);
  if (options.until !== undefined) walk.until(options.until);
  if (options.author !== undefined) walk.author(options.author);
  if (options.grep !== undefined) walk.grep(options.grep);
  if (options.sort !== undefined) walk.sort(options.sort);
  return walk.list();
}

export function revRange(store, fromOid, toOid, options = {}) {
  return revList(store, [toOid], { ...options, exclude: [fromOid] });
}

export function symmetricDifference(store, a, b) {
  const ancestorsA = ancestors(store, a);
  const ancestorsB = ancestors(store, b);
  const onlyA = [...ancestorsA].filter((oid) => !ancestorsB.has(oid));
  const onlyB = [...ancestorsB].filter((oid) => !ancestorsA.has(oid));
  const describe = (oid) => ({ oid, commit: readCommit(store, oid).commit });
  return { onlyA: onlyA.map(describe), onlyB: onlyB.map(describe) };
}

export function aheadBehind(store, local, upstream) {
  const diff = symmetricDifference(store, local, upstream);
  return { ahead: diff.onlyA.length, behind: diff.onlyB.length };
}

export function describeCommit(store, oid) {
  const { oid: resolved, commit } = readCommit(store, oid);
  return {
    oid: resolved,
    tree: commit.tree,
    parents: commit.parents,
    author: commit.author,
    committer: commit.committer,
    message: commit.message,
    subject: commit.subject,
    date: new Date(commit.committer.timestamp * 1000),
  };
}
