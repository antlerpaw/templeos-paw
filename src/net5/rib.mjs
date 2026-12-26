import { normalizeRoute, cloneRoute, routesEqual } from './attributes.mjs';
import { selectBest, explainBest } from './bestpath.mjs';
import { parsePrefix, DualStackTrie } from './ip.mjs';

export class Rib {
  constructor(options = {}) {
    this.options = options;
    this.adjIn = new Map();
    this.loc = new Map();
    this.adjOut = new Map();
    this.version = 0;
    this.history = [];
  }
  record(event) {
    this.version++;
    this.history.push({ version: this.version, ...event });
    if (this.history.length > 512) {
      this.history.splice(0, this.history.length - 512);
    }
  }
  peerTable(store, peerId) {
    if (!store.has(peerId)) {
      store.set(peerId, new Map());
    }
    return store.get(peerId);
  }
  installAdjIn(peerId, routeInput) {
    const route = normalizeRoute({ ...routeInput, peerId });
    const table = this.peerTable(this.adjIn, peerId);
    const previous = table.get(route.prefix) || null;
    table.set(route.prefix, route);
    const changed = !previous || !routesEqual(previous, route);
    if (changed) {
      this.record({ type: 'adj-in-install', peerId, prefix: route.prefix });
    }
    return { previous, route, changed };
  }
  withdrawAdjIn(peerId, prefix) {
    const normalized = parsePrefix(prefix).text;
    const table = this.adjIn.get(peerId);
    if (!table || !table.has(normalized)) {
      return null;
    }
    const removed = table.get(normalized);
    table.delete(normalized);
    this.record({ type: 'adj-in-withdraw', peerId, prefix: normalized });
    return removed;
  }
  clearPeer(peerId) {
    const table = this.adjIn.get(peerId);
    const prefixes = table ? [...table.keys()] : [];
    this.adjIn.delete(peerId);
    this.adjOut.delete(peerId);
    if (prefixes.length > 0) {
      this.record({ type: 'peer-clear', peerId, prefixes });
    }
    return prefixes;
  }
  adjInRoutes(peerId) {
    if (peerId !== undefined) {
      const table = this.adjIn.get(peerId);
      return table ? [...table.values()].map((route) => cloneRoute(route)) : [];
    }
    const all = [];
    for (const table of this.adjIn.values()) {
      for (const route of table.values()) {
        all.push(cloneRoute(route));
      }
    }
    return all;
  }
  candidatesFor(prefix) {
    const normalized = parsePrefix(prefix).text;
    const candidates = [];
    for (const table of this.adjIn.values()) {
      const route = table.get(normalized);
      if (route) {
        candidates.push(cloneRoute(route));
      }
    }
    return candidates;
  }
  allPrefixes() {
    const prefixes = new Set();
    for (const table of this.adjIn.values()) {
      for (const prefix of table.keys()) {
        prefixes.add(prefix);
      }
    }
    for (const prefix of this.loc.keys()) {
      prefixes.add(prefix);
    }
    return [...prefixes].sort();
  }
  recomputePrefix(prefix, options = {}) {
    const normalized = parsePrefix(prefix).text;
    const candidates = this.candidatesFor(normalized);
    const previous = this.loc.get(normalized) || null;
    const { best, ranked, explanation } = selectBest(candidates, {
      ...this.options, ...options,
    });
    let changed = false;
    if (best === null) {
      if (previous !== null) {
        this.loc.delete(normalized);
        changed = true;
        this.record({ type: 'loc-withdraw', prefix: normalized });
      }
    } else if (!previous || !routesEqual(previous, best)
      || previous.peerId !== best.peerId) {
      this.loc.set(normalized, cloneRoute(best));
      changed = true;
      this.record({ type: 'loc-install', prefix: normalized, peerId: best.peerId });
    }
    return { prefix: normalized, previous, best, ranked, explanation, changed };
  }
  recomputeAll(options = {}) {
    const results = [];
    for (const prefix of this.allPrefixes()) {
      results.push(this.recomputePrefix(prefix, options));
    }
    return results;
  }
  locRoutes() {
    return [...this.loc.values()]
      .map((route) => cloneRoute(route))
      .sort((a, b) => a.prefix.localeCompare(b.prefix));
  }
  bestFor(prefix) {
    const route = this.loc.get(parsePrefix(prefix).text);
    return route ? cloneRoute(route) : null;
  }
  setAdjOut(peerId, routes) {
    const previous = this.adjOutRoutes(peerId);
    const table = new Map();
    for (const routeInput of routes) {
      const route = normalizeRoute(routeInput);
      table.set(route.prefix, route);
    }
    this.adjOut.set(peerId, table);
    const announced = [];
    const withdrawn = [];
    const previousByPrefix = new Map(previous.map((route) => [route.prefix, route]));
    for (const route of table.values()) {
      const old = previousByPrefix.get(route.prefix);
      if (!old || !routesEqual(old, route)) {
        announced.push(cloneRoute(route));
      }
    }
    for (const route of previous) {
      if (!table.has(route.prefix)) {
        withdrawn.push(route.prefix);
      }
    }
    announced.sort((a, b) => a.prefix.localeCompare(b.prefix));
    withdrawn.sort();
    if (announced.length > 0 || withdrawn.length > 0) {
      this.record({ type: 'adj-out', peerId, announced: announced.length, withdrawn: withdrawn.length });
    }
    return { announced, withdrawn };
  }
  adjOutRoutes(peerId) {
    const table = this.adjOut.get(peerId);
    if (!table) {
      return [];
    }
    return [...table.values()]
      .map((route) => cloneRoute(route))
      .sort((a, b) => a.prefix.localeCompare(b.prefix));
  }
  lookup(address) {
    const trie = new DualStackTrie();
    for (const route of this.loc.values()) {
      trie.insert(route.prefix, route);
    }
    const found = trie.longestMatch(address);
    if (!found) {
      return null;
    }
    return { prefix: found.prefix, route: cloneRoute(found.value) };
  }
  explain(prefix, options = {}) {
    return explainBest(this.candidatesFor(prefix), { ...this.options, ...options });
  }
  stats() {
    let adjInCount = 0;
    for (const table of this.adjIn.values()) {
      adjInCount += table.size;
    }
    let adjOutCount = 0;
    for (const table of this.adjOut.values()) {
      adjOutCount += table.size;
    }
    return {
      adjIn: adjInCount,
      loc: this.loc.size,
      adjOut: adjOutCount,
      peers: this.adjIn.size,
      version: this.version,
    };
  }
  snapshot() {
    const adjIn = {};
    for (const [peerId, table] of this.adjIn) {
      adjIn[peerId] = [...table.values()].map((route) => cloneRoute(route));
    }
    const adjOut = {};
    for (const [peerId, table] of this.adjOut) {
      adjOut[peerId] = [...table.values()].map((route) => cloneRoute(route));
    }
    return { adjIn, loc: this.locRoutes(), adjOut, stats: this.stats() };
  }
}
