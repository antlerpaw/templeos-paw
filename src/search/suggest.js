import { normalizeTerm, Tokenizer } from './tokenizer.js';
import { spellCandidates, TrigramIndex } from './fuzzy.js';
class TrieNode {
  constructor() {
    this.children = new Map();
    this.isEnd = false;
    this.frequency = 0;
    this.term = null;
  }
}
export class Trie {
  constructor() {
    this.root = new TrieNode();
    this.size = 0;
  }
  insert(term, frequency = 1) {
    const clean = normalizeTerm(term);
    if (!clean) return false;
    let node = this.root;
    for (const ch of clean) {
      if (!node.children.has(ch)) node.children.set(ch, new TrieNode());
      node = node.children.get(ch);
    }
    if (!node.isEnd) this.size++;
    node.isEnd = true;
    node.term = clean;
    node.frequency += frequency;
    return true;
  }
  insertAll(terms) {
    if (terms instanceof Map) {
      for (const [term, freq] of terms) this.insert(term, freq);
    } else {
      for (const term of terms) this.insert(term);
    }
    return this.size;
  }
  has(term) {
    const node = this.findNode(normalizeTerm(term));
    return Boolean(node?.isEnd);
  }
  frequency(term) {
    return this.findNode(normalizeTerm(term))?.frequency ?? 0;
  }
  findNode(prefix) {
    let node = this.root;
    for (const ch of prefix) {
      node = node.children.get(ch);
      if (!node) return null;
    }
    return node;
  }
  remove(term) {
    const clean = normalizeTerm(term);
    const removeFrom = (node, depth) => {
      if (depth === clean.length) {
        if (!node.isEnd) return false;
        node.isEnd = false;
        node.frequency = 0;
        this.size--;
        return node.children.size === 0;
      }
      const child = node.children.get(clean[depth]);
      if (!child) return false;
      if (removeFrom(child, depth + 1)) node.children.delete(clean[depth]);
      return !node.isEnd && node.children.size === 0;
    };
    return removeFrom(this.root, 0);
  }
  completions(prefix, limit = 10) {
    const clean = normalizeTerm(prefix);
    const startNode = this.findNode(clean);
    if (!startNode) return [];
    const results = [];
    const stack = [[startNode, clean]];
    while (stack.length) {
      const [node, current] = stack.pop();
      if (node.isEnd) results.push({ term: current, frequency: node.frequency });
      for (const [ch, child] of node.children) {
        stack.push([child, current + ch]);
      }
    }
    results.sort((a, b) => b.frequency - a.frequency
      || a.term.length - b.term.length || a.term.localeCompare(b.term));
    return results.slice(0, limit);
  }
  longestPrefix(text) {
    const clean = normalizeTerm(text);
    let node = this.root;
    let longest = '';
    let current = '';
    for (const ch of clean) {
      node = node.children.get(ch);
      if (!node) break;
      current += ch;
      if (node.isEnd) longest = current;
    }
    return longest;
  }
  clear() {
    this.root = new TrieNode();
    this.size = 0;
  }
}
export class SuggestEngine {
  constructor(options = {}) {
    this.trie = new Trie();
    this.trigramIndex = new TrigramIndex();
    this.frequencies = new Map();
    this.tokenizer = options.tokenizer ?? new Tokenizer();
    this.phrases = new Map();
    this.queryLog = new Map();
  }
  addTerm(term, frequency = 1) {
    const clean = normalizeTerm(term);
    if (!clean) return;
    this.frequencies.set(clean, (this.frequencies.get(clean) ?? 0) + frequency);
    this.trie.insert(clean, frequency);
    this.trigramIndex.add(clean);
  }
  addTerms(terms) {
    if (terms instanceof Map) {
      for (const [term, freq] of terms) this.addTerm(term, freq);
    } else {
      for (const term of terms) this.addTerm(term);
    }
  }
  addDocument(doc, fields = ['title', 'body', 'tags']) {
    for (const field of fields) {
      const value = doc?.[field];
      if (!value) continue;
      const terms = this.tokenizer.terms(Array.isArray(value) ? value.join(' ') : value);
      for (const term of terms) this.addTerm(term);
      for (let i = 0; i + 1 < terms.length; i++) {
        const phrase = `${terms[i]} ${terms[i + 1]}`;
        this.phrases.set(phrase, (this.phrases.get(phrase) ?? 0) + 1);
      }
      if (field === 'title' && typeof value === 'string') {
        const title = value.trim().toLowerCase();
        if (title) this.phrases.set(title, (this.phrases.get(title) ?? 0) + 3);
      }
    }
  }
  addDocuments(docs, fields) {
    for (const doc of docs) this.addDocument(doc, fields);
  }
  recordQuery(query, weight = 1) {
    const clean = String(query ?? '').trim().toLowerCase();
    if (!clean) return;
    this.queryLog.set(clean, (this.queryLog.get(clean) ?? 0) + weight);
    for (const term of clean.split(/\s+/)) this.addTerm(term, weight);
  }
  suggest(prefix, limit = 10) {
    const clean = String(prefix ?? '').trim().toLowerCase();
    if (!clean) return this.popular(limit);
    const words = clean.split(/\s+/);
    const lastWord = words[words.length - 1];
    const head = words.slice(0, -1).join(' ');
    const termSuggestions = this.trie.completions(lastWord, limit * 2)
      .map((entry) => ({
        text: head ? `${head} ${entry.term}` : entry.term,
        term: entry.term,
        frequency: entry.frequency,
        type: 'term',
      }));
    const phraseSuggestions = [];
    for (const [phrase, frequency] of this.phrases) {
      if (phrase.startsWith(clean) && phrase !== clean) {
        phraseSuggestions.push({ text: phrase, term: phrase, frequency, type: 'phrase' });
      }
    }
    const querySuggestions = [];
    for (const [query, frequency] of this.queryLog) {
      if (query.startsWith(clean) && query !== clean) {
        querySuggestions.push({ text: query, term: query, frequency: frequency * 2, type: 'query' });
      }
    }
    const merged = new Map();
    for (const suggestion of [...querySuggestions, ...phraseSuggestions, ...termSuggestions]) {
      const existing = merged.get(suggestion.text);
      if (!existing || suggestion.frequency > existing.frequency) {
        merged.set(suggestion.text, suggestion);
      }
    }
    return [...merged.values()]
      .sort((a, b) => b.frequency - a.frequency || a.text.length - b.text.length)
      .slice(0, limit);
  }
  popular(limit = 10) {
    return [...this.queryLog.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([text, frequency]) => ({ text, term: text, frequency, type: 'query' }));
  }
  correct(term, limit = 5) {
    const clean = normalizeTerm(term);
    if (!clean || this.trie.has(clean)) return [];
    const vocabulary = [...this.frequencies.keys()];
    return spellCandidates(clean, vocabulary, {
      limit,
      frequencies: this.frequencies,
      trigramIndex: this.trigramIndex,
    });
  }
  didYouMean(query) {
    const words = String(query ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    let changed = false;
    const corrected = words.map((word) => {
      const clean = normalizeTerm(word);
      if (!clean || this.trie.has(clean) || clean.length <= 2) return word;
      const candidates = this.correct(clean, 1);
      if (candidates.length && candidates[0].distance <= 2) {
        changed = true;
        return candidates[0].term;
      }
      return word;
    });
    return changed ? corrected.join(' ') : null;
  }
  relatedTerms(term, limit = 10) {
    const clean = normalizeTerm(term);
    const related = new Map();
    for (const [phrase, frequency] of this.phrases) {
      const words = phrase.split(/\s+/);
      const index = words.indexOf(clean);
      if (index === -1) continue;
      for (const word of words) {
        if (word === clean) continue;
        related.set(word, (related.get(word) ?? 0) + frequency);
      }
    }
    return [...related.entries()]
      .map(([relatedTerm, score]) => ({ term: relatedTerm, score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
  rebuild(frequencies) {
    this.trie.clear();
    this.trigramIndex.clear();
    this.frequencies.clear();
    this.addTerms(frequencies);
  }
  stats() {
    return {
      terms: this.trie.size,
      phrases: this.phrases.size,
      queries: this.queryLog.size,
    };
  }
}
export function autocomplete(prefix, vocabulary, limit = 10) {
  const trie = new Trie();
  trie.insertAll(vocabulary);
  return trie.completions(prefix, limit);
}
