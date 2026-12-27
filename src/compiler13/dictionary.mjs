// Dictionary of PawForth words: primitives, colon definitions, constants,
// variables, created words, deferred words and values, organised into
// simple wordlists with a search order.
import { PawForthError, THROW_CODES } from "./errors.mjs";

let nextEntryId = 1;

export class DictionaryEntry {
  constructor(name, options = {}) {
    this.id = nextEntryId;
    nextEntryId += 1;
    this.name = String(name).toUpperCase();
    this.originalName = String(name);
    this.kind = options.kind ?? "primitive";
    this.code = options.code ?? null;
    this.body = options.body ?? null;
    this.immediate = options.immediate === true;
    this.compileOnly = options.compileOnly === true;
    this.interpretOnly = options.interpretOnly === true;
    this.hidden = options.hidden === true;
    this.vocabulary = options.vocabulary ?? "FORTH";
    this.doc = options.doc ?? "";
    this.category = options.category ?? "core";
    this.stackEffect = options.stackEffect ?? "";
    this.value = options.value;
    this.address = options.address ?? null;
    this.target = options.target ?? null;
    this.doesBody = options.doesBody ?? null;
    this.locals = options.locals ?? [];
    this.source = options.source ?? null;
    this.createdAt = options.createdAt ?? null;
    this.executionCount = 0;
    this.primitiveName = options.primitiveName ?? null;
  }
  get isColon() {
    return this.kind === "colon" || this.kind === "noname";
  }
  get xt() {
    return this;
  }
  describe() {
    const flags = [];
    if (this.immediate) flags.push("IMMEDIATE");
    if (this.compileOnly) flags.push("COMPILE-ONLY");
    if (this.hidden) flags.push("HIDDEN");
    return {
      id: this.id,
      name: this.name,
      kind: this.kind,
      vocabulary: this.vocabulary,
      category: this.category,
      doc: this.doc,
      stackEffect: this.stackEffect,
      flags,
      bodyLength: this.body ? this.body.length : 0,
      address: this.address,
      executionCount: this.executionCount,
    };
  }
  toJSON() {
    return this.describe();
  }
}

export class PawDictionary {
  constructor() {
    this.entries = [];
    this.searchOrder = ["FORTH"];
    this.currentVocabulary = "FORTH";
    this.vocabularies = new Set(["FORTH"]);
    this.latestCreated = null;
    this.latestDefined = null;
  }

  add(entry) {
    if (!entry.name && entry.kind !== "noname") {
      throw new PawForthError(THROW_CODES.ATTEMPT_TO_USE_ZERO_LENGTH_STRING, "empty definition name");
    }
    if (entry.name.length > 128) {
      throw new PawForthError(THROW_CODES.DEFINITION_NAME_TOO_LONG, `name too long: ${entry.name}`);
    }
    this.entries.push(entry);
    this.latestDefined = entry;
    if (entry.kind === "create") this.latestCreated = entry;
    return entry;
  }

  define(name, options = {}) {
    return this.add(new DictionaryEntry(name, {
      vocabulary: this.currentVocabulary,
      ...options,
    }));
  }

  lookup(name, options = {}) {
    const wanted = String(name).toUpperCase();
    const order = options.vocabulary
      ? [options.vocabulary]
      : options.allVocabularies
        ? null
        : this.searchOrder;
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      const entry = this.entries[i];
      if (entry.name !== wanted) continue;
      if (entry.hidden && !options.includeHidden) continue;
      if (order && !order.includes(entry.vocabulary)) continue;
      return entry;
    }
    return null;
  }

  lookupAll(name) {
    const wanted = String(name).toUpperCase();
    return this.entries.filter((entry) => entry.name === wanted && !entry.hidden);
  }

  has(name) {
    return this.lookup(name) !== null;
  }

  words(options = {}) {
    const seen = new Set();
    const result = [];
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      const entry = this.entries[i];
      if (entry.hidden && !options.includeHidden) continue;
      if (options.vocabulary && entry.vocabulary !== options.vocabulary) continue;
      if (options.category && entry.category !== options.category) continue;
      if (!options.all && seen.has(entry.name)) continue;
      seen.add(entry.name);
      result.push(entry);
    }
    if (options.sorted !== false) {
      result.sort((a, b) => a.name.localeCompare(b.name));
    }
    return result;
  }

  wordNames(options = {}) {
    return this.words(options).map((entry) => entry.name);
  }

  categories() {
    const counts = new Map();
    for (const entry of this.words()) {
      counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => a.category.localeCompare(b.category));
  }

  forget(name) {
    const wanted = String(name).toUpperCase();
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      if (this.entries[i].name === wanted) {
        const removed = this.entries.splice(i);
        this.latestDefined = this.entries[this.entries.length - 1] ?? null;
        this.latestCreated = [...this.entries].reverse().find((e) => e.kind === "create") ?? null;
        return removed;
      }
    }
    throw new PawForthError(THROW_CODES.INVALID_FORGET, `FORGET: unknown word ${wanted}`);
  }

  truncate(length) {
    if (length < 0 || length > this.entries.length) {
      throw new PawForthError(THROW_CODES.INVALID_FORGET, "invalid dictionary truncation");
    }
    const removed = this.entries.splice(length);
    this.latestDefined = this.entries[this.entries.length - 1] ?? null;
    this.latestCreated = [...this.entries].reverse().find((e) => e.kind === "create") ?? null;
    return removed;
  }

  markerSnapshot() {
    return {
      length: this.entries.length,
      searchOrder: [...this.searchOrder],
      currentVocabulary: this.currentVocabulary,
    };
  }

  restoreMarker(snapshot) {
    this.truncate(snapshot.length);
    this.searchOrder = [...snapshot.searchOrder];
    this.currentVocabulary = snapshot.currentVocabulary;
  }

  ensureVocabulary(name) {
    const vocabulary = String(name).toUpperCase();
    this.vocabularies.add(vocabulary);
    return vocabulary;
  }

  setSearchOrder(order) {
    if (order.length === 0) {
      throw new PawForthError(THROW_CODES.SEARCH_ORDER_UNDERFLOW, "empty search order");
    }
    if (order.length > 16) {
      throw new PawForthError(THROW_CODES.SEARCH_ORDER_OVERFLOW, "search order too deep");
    }
    this.searchOrder = order.map((name) => this.ensureVocabulary(name));
    return [...this.searchOrder];
  }

  also() {
    const top = this.searchOrder[0] ?? "FORTH";
    return this.setSearchOrder([top, ...this.searchOrder]);
  }

  previous() {
    if (this.searchOrder.length <= 1) {
      throw new PawForthError(THROW_CODES.SEARCH_ORDER_UNDERFLOW, "PREVIOUS with empty search order");
    }
    this.searchOrder = this.searchOrder.slice(1);
    return [...this.searchOrder];
  }

  only() {
    this.searchOrder = ["FORTH"];
    return [...this.searchOrder];
  }

  definitions(vocabulary) {
    this.currentVocabulary = this.ensureVocabulary(vocabulary ?? this.searchOrder[0] ?? "FORTH");
    return this.currentVocabulary;
  }

  search(pattern) {
    const needle = String(pattern).toUpperCase();
    return this.words().filter((entry) => {
      return entry.name.includes(needle)
        || entry.doc.toUpperCase().includes(needle)
        || entry.category.toUpperCase().includes(needle);
    });
  }

  stats() {
    const byKind = {};
    const byVocabulary = {};
    let immediate = 0;
    let compileOnly = 0;
    let totalBodyInstructions = 0;
    for (const entry of this.entries) {
      byKind[entry.kind] = (byKind[entry.kind] ?? 0) + 1;
      byVocabulary[entry.vocabulary] = (byVocabulary[entry.vocabulary] ?? 0) + 1;
      if (entry.immediate) immediate += 1;
      if (entry.compileOnly) compileOnly += 1;
      if (entry.body) totalBodyInstructions += entry.body.length;
    }
    return {
      entries: this.entries.length,
      visibleWords: this.words().length,
      byKind,
      byVocabulary,
      immediate,
      compileOnly,
      totalBodyInstructions,
      searchOrder: [...this.searchOrder],
      currentVocabulary: this.currentVocabulary,
    };
  }
}

export function createDictionary() {
  return new PawDictionary();
}

export function isExecutionToken(value) {
  return value instanceof DictionaryEntry;
}

export function xtName(value) {
  if (value instanceof DictionaryEntry) return value.name || ":NONAME";
  return null;
}
