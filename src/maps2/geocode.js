// geocode.js — offline geocoding over a bundled place index: a trie
// with prefix + bounded-fuzzy search, token indexing, abbreviation
// expansion, importance/distance ranking and reverse geocoding.
// No dependencies.

import { haversineMeters, bboxContains } from './geo.js';

// -------------------------------------------------------------- normalization

const ABBREVIATIONS = {
  st: 'street', str: 'street', rd: 'road', ave: 'avenue', av: 'avenue',
  blvd: 'boulevard', dr: 'drive', ln: 'lane', pl: 'place', sq: 'square',
  hwy: 'highway', mt: 'mount', ft: 'fort', pt: 'point',
  ul: 'ulica', al: 'aleja', pl_: 'plac',
};

const EXTRA_FOLDS = {
  ł: 'l', đ: 'd', ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', þ: 'th', ð: 'd',
};

/** Lowercase, strip diacritics/punctuation, collapse whitespace. */
export function normalizeText(text) {
  let out = '';
  for (const char of String(text).toLowerCase()) {
    out += EXTRA_FOLDS[char] ?? char;
  }
  return out
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function tokenize(text, { expandAbbreviations = true } = {}) {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  return normalized.split(' ').map((token) => (
    expandAbbreviations ? ABBREVIATIONS[token] ?? token : token
  ));
}

export function expandAbbreviations(text) {
  return tokenize(text).join(' ');
}

/** Classic Levenshtein edit distance. */
export function levenshtein(a, b) {
  const s = String(a);
  const t = String(b);
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    const current = [i];
    for (let j = 1; j <= t.length; j++) {
      current[j] = Math.min(
        prev[j] + 1,
        current[j - 1] + 1,
        prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1),
      );
    }
    prev = current;
  }
  return prev[t.length];
}

/** American Soundex, for phonetic fallback matching. */
export function soundex(word) {
  const letters = normalizeText(word).replace(/[^a-z]/g, '');
  if (!letters) return '';
  const codes = {
    b: '1', f: '1', p: '1', v: '1',
    c: '2', g: '2', j: '2', k: '2', q: '2', s: '2', x: '2', z: '2',
    d: '3', t: '3', l: '4', m: '5', n: '5', r: '6',
  };
  let result = letters[0].toUpperCase();
  let prevCode = codes[letters[0]] ?? '';
  for (const char of letters.slice(1)) {
    const code = codes[char] ?? '';
    if (code && code !== prevCode) result += code;
    if (char !== 'h' && char !== 'w') prevCode = code;
    if (result.length === 4) break;
  }
  return result.padEnd(4, '0');
}

// ---------------------------------------------------------------------- trie

class TrieNode {
  constructor() {
    this.children = new Map();
    this.payloads = []; // payloads for words ending exactly here
    this.subtreeCount = 0;
  }
}

/**
 * Trie mapping normalized words to payloads. Supports exact lookup,
 * prefix enumeration (autocomplete) and Levenshtein-bounded fuzzy
 * search that walks the trie with a DP row, pruning branches whose
 * minimum possible distance exceeds the budget.
 */
export class Trie {
  constructor() {
    this.root = new TrieNode();
    this.wordCount = 0;
  }

  insert(word, payload) {
    const key = normalizeText(word);
    if (!key) return this;
    let node = this.root;
    node.subtreeCount++;
    for (const char of key) {
      if (!node.children.has(char)) node.children.set(char, new TrieNode());
      node = node.children.get(char);
      node.subtreeCount++;
    }
    if (!node.payloads.length) this.wordCount++;
    node.payloads.push(payload);
    return this;
  }

  nodeFor(prefix) {
    let node = this.root;
    for (const char of normalizeText(prefix)) {
      node = node.children.get(char);
      if (!node) return null;
    }
    return node;
  }

  has(word) {
    const node = this.nodeFor(word);
    return Boolean(node && node.payloads.length);
  }

  get(word) {
    return this.nodeFor(word)?.payloads ?? [];
  }

  /** All {word, payload} pairs under a prefix, alphabetical, capped. */
  searchPrefix(prefix, limit = 100) {
    const start = this.nodeFor(prefix);
    if (!start) return [];
    const results = [];
    const walk = (node, word) => {
      if (results.length >= limit) return;
      for (const payload of node.payloads) {
        results.push({ word, payload });
        if (results.length >= limit) return;
      }
      for (const char of [...node.children.keys()].sort()) {
        walk(node.children.get(char), word + char);
        if (results.length >= limit) return;
      }
    };
    walk(start, normalizeText(prefix));
    return results;
  }

  countWithPrefix(prefix) {
    return this.nodeFor(prefix)?.subtreeCount ?? 0;
  }

  /**
   * Words within maxDistance edits of query. Returns
   * [{word, payload, distance}] sorted by distance then word.
   */
  fuzzySearch(query, maxDistance = 1, limit = 100) {
    const target = normalizeText(query);
    if (!target) return [];
    const results = [];
    const initialRow = Array.from({ length: target.length + 1 }, (_, i) => i);
    const walk = (node, char, word, prevRow) => {
      const row = [prevRow[0] + 1];
      for (let j = 1; j <= target.length; j++) {
        row[j] = Math.min(
          prevRow[j] + 1,
          row[j - 1] + 1,
          prevRow[j - 1] + (target[j - 1] === char ? 0 : 1),
        );
      }
      if (row[target.length] <= maxDistance) {
        for (const payload of node.payloads) {
          results.push({ word, payload, distance: row[target.length] });
        }
      }
      if (Math.min(...row) > maxDistance) return;
      for (const [nextChar, child] of node.children) {
        walk(child, nextChar, word + nextChar, row);
      }
    };
    for (const [char, child] of this.root.children) {
      walk(child, char, char, initialRow);
    }
    return results
      .sort((a, b) => a.distance - b.distance
        || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
      .slice(0, limit);
  }

  remove(word, payload = undefined) {
    const key = normalizeText(word);
    const path = [this.root];
    let node = this.root;
    for (const char of key) {
      node = node.children.get(char);
      if (!node) return false;
      path.push(node);
    }
    const before = node.payloads.length;
    node.payloads = payload === undefined
      ? []
      : node.payloads.filter((p) => p !== payload);
    if (node.payloads.length === before) return false;
    if (!node.payloads.length) this.wordCount--;
    for (const entry of path) entry.subtreeCount--;
    // Prune now-empty branches from the leaf upward.
    for (let i = key.length; i > 0; i--) {
      const child = path[i];
      if (child.payloads.length || child.children.size) break;
      path[i - 1].children.delete(key[i - 1]);
    }
    return true;
  }

  get size() {
    return this.wordCount;
  }
}

// ------------------------------------------------------------------ geocoder

export const PLACE_TYPES = Object.freeze([
  'country', 'state', 'city', 'town', 'village', 'suburb',
  'street', 'address', 'poi', 'postcode',
]);

const TYPE_RANK = {
  country: 10, state: 9, city: 8, town: 7, village: 6, suburb: 5,
  street: 4, address: 3, poi: 2, postcode: 1,
};

export class Geocoder {
  constructor() {
    this.places = new Map();
    this.nameTrie = new Trie(); // full normalized names/aliases
    this.tokenTrie = new Trie(); // individual tokens
    this.soundexIndex = new Map(); // code -> Set of place ids
  }

  get size() {
    return this.places.size;
  }

  addPlace(place) {
    if (!place.id) throw new TypeError('addPlace: id is required');
    if (!place.name) throw new TypeError('addPlace: name is required');
    if (!Number.isFinite(place.lon) || !Number.isFinite(place.lat)) {
      throw new TypeError('addPlace: lon/lat must be finite');
    }
    if (this.places.has(place.id)) this.removePlace(place.id);
    const record = {
      id: place.id,
      name: place.name,
      aliases: place.aliases ?? [],
      lon: place.lon,
      lat: place.lat,
      type: place.type ?? 'poi',
      importance: place.importance
        ?? Math.min(1, Math.log10((place.population ?? 0) + 1) / 7),
      population: place.population ?? null,
      address: place.address ?? null,
      bbox: place.bbox ?? null,
    };
    this.places.set(record.id, record);
    const names = [record.name, ...record.aliases];
    for (const name of names) {
      this.nameTrie.insert(expandAbbreviations(name), record.id);
      for (const token of new Set(tokenize(name))) {
        this.tokenTrie.insert(token, record.id);
      }
      for (const token of tokenize(name)) {
        const code = soundex(token);
        if (!this.soundexIndex.has(code)) this.soundexIndex.set(code, new Set());
        this.soundexIndex.get(code).add(record.id);
      }
    }
    return record;
  }

  addPlaces(places) {
    for (const place of places) this.addPlace(place);
    return this;
  }

  removePlace(id) {
    const record = this.places.get(id);
    if (!record) return false;
    for (const name of [record.name, ...record.aliases]) {
      this.nameTrie.remove(expandAbbreviations(name), id);
      for (const token of new Set(tokenize(name))) {
        this.tokenTrie.remove(token, id);
      }
      for (const token of tokenize(name)) {
        this.soundexIndex.get(soundex(token))?.delete(id);
      }
    }
    this.places.delete(id);
    return true;
  }

  /**
   * Forward geocode. Scoring combines match quality (exact > prefix >
   * token > fuzzy > phonetic), place importance/type, and optional
   * proximity bias (`near: {lon, lat}`). Options: limit, types, bbox,
   * fuzzy (default true).
   */
  search(query, { limit = 10, near = null, types = null, bbox = null, fuzzy = true } = {}) {
    const normalized = expandAbbreviations(query);
    if (!normalized) return [];
    const queryTokens = normalized.split(' ');
    const scores = new Map(); // id -> best match score
    const bump = (id, score) => {
      if (score > (scores.get(id) ?? -Infinity)) scores.set(id, score);
    };

    // Exact full-name match.
    for (const id of this.nameTrie.get(normalized)) bump(id, 100);
    // Full-name prefix (autocomplete-style).
    for (const { word, payload } of this.nameTrie.searchPrefix(normalized, 500)) {
      bump(payload, 80 - Math.min(20, word.length - normalized.length));
    }
    // Every query token present (possibly as a token prefix).
    const tokenMatches = queryTokens.map((token) => {
      const ids = new Set();
      for (const { payload } of this.tokenTrie.searchPrefix(token, 1000)) {
        ids.add(payload);
      }
      return ids;
    });
    if (tokenMatches.length) {
      const [first, ...rest] = tokenMatches;
      for (const id of first) {
        if (rest.every((set) => set.has(id))) bump(id, 70);
        else bump(id, 40);
      }
    }
    // Fuzzy token match for typos, only when it can still matter.
    if (fuzzy) {
      for (const token of queryTokens) {
        if (token.length < 4) continue;
        const maxDistance = token.length >= 7 ? 2 : 1;
        for (const hit of this.tokenTrie.fuzzySearch(token, maxDistance, 200)) {
          bump(hit.payload, 55 - hit.distance * 10);
        }
      }
    }
    // Phonetic fallback.
    for (const token of queryTokens) {
      const ids = this.soundexIndex.get(soundex(token));
      if (ids) for (const id of ids) bump(id, 25);
    }

    const results = [];
    for (const [id, matchScore] of scores) {
      const place = this.places.get(id);
      if (!place) continue;
      if (types && !types.includes(place.type)) continue;
      if (bbox && !bboxContains(bbox, place.lon, place.lat)) continue;
      let score = matchScore
        + place.importance * 15
        + (TYPE_RANK[place.type] ?? 0);
      let distance = null;
      if (near) {
        distance = haversineMeters(near.lon, near.lat, place.lon, place.lat);
        // Up to +20 for being right at the focus point, decaying by km.
        score += 20 / (1 + distance / 10000);
      }
      results.push({ place, score, matchScore, distance });
    }
    return results
      .sort((a, b) => b.score - a.score
        || (a.place.name < b.place.name ? -1 : 1))
      .slice(0, limit);
  }

  /** Name completions for a typed prefix, best places first. */
  autocomplete(prefix, { limit = 10, near = null } = {}) {
    const normalized = expandAbbreviations(prefix);
    if (!normalized) return [];
    const seen = new Map();
    for (const { payload } of this.nameTrie.searchPrefix(normalized, 1000)) {
      const place = this.places.get(payload);
      if (!place) continue;
      let score = place.importance * 15 + (TYPE_RANK[place.type] ?? 0);
      if (near) {
        const distance = haversineMeters(near.lon, near.lat, place.lon, place.lat);
        score += 20 / (1 + distance / 10000);
      }
      if (!seen.has(payload) || score > seen.get(payload).score) {
        seen.set(payload, { place, score });
      }
    }
    return [...seen.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  /** Nearest places to a coordinate, closest first. */
  reverse(lon, lat, { limit = 5, maxDistanceM = Infinity, types = null } = {}) {
    const results = [];
    for (const place of this.places.values()) {
      if (types && !types.includes(place.type)) continue;
      const distance = haversineMeters(lon, lat, place.lon, place.lat);
      if (distance <= maxDistanceM) results.push({ place, distance });
    }
    return results.sort((a, b) => a.distance - b.distance).slice(0, limit);
  }

  stats() {
    const byType = {};
    for (const place of this.places.values()) {
      byType[place.type] = (byType[place.type] ?? 0) + 1;
    }
    return {
      placeCount: this.places.size,
      nameCount: this.nameTrie.size,
      tokenCount: this.tokenTrie.size,
      byType,
    };
  }

  toJSON() {
    return { places: [...this.places.values()] };
  }

  static fromJSON(data) {
    const geocoder = new Geocoder();
    geocoder.addPlaces(data.places ?? []);
    return geocoder;
  }
}

/** Split "12 Main Street" / "Main Street 12" into house number + street. */
export function parseAddressQuery(query) {
  const text = String(query).trim();
  let m = /^(\d+[a-zA-Z]?)\s+(.+)$/.exec(text);
  if (m) return { houseNumber: m[1], street: m[2] };
  m = /^(.+?)\s+(\d+[a-zA-Z]?)$/.exec(text);
  if (m) return { houseNumber: m[2], street: m[1] };
  return { houseNumber: null, street: text };
}

export function formatPlace(place) {
  const parts = [place.name];
  if (place.address) parts.push(place.address);
  return parts.join(', ');
}
