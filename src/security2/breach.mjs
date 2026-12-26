import { COMMON_PASSWORDS } from "./generator.mjs";
import { sha1Hex } from "./sha1.mjs";
export function sha1PrefixSuffix(password) {
  const hash = sha1Hex(password).toUpperCase();
  return { hash, prefix: hash.slice(0, 5), suffix: hash.slice(5) };
}
export class LocalBreachCorpus {
  constructor(entries) {
    this.byPrefix = new Map();
    this.totalPasswords = 0;
    if (entries) {
      for (const entry of entries) {
        this.add(entry.password, entry.count);
      }
    }
  }
  add(password, count) {
    const parts = sha1PrefixSuffix(password);
    if (!this.byPrefix.has(parts.prefix)) {
      this.byPrefix.set(parts.prefix, new Map());
    }
    const bucket = this.byPrefix.get(parts.prefix);
    const previous = bucket.get(parts.suffix) || 0;
    bucket.set(parts.suffix, previous + (count || 1));
    this.totalPasswords++;
    return this;
  }
  addMany(passwords) {
    for (const password of passwords) {
      this.add(password, 1);
    }
    return this;
  }
  lookupPrefix(prefix) {
    const clean = String(prefix).toUpperCase();
    if (!/^[0-9A-F]{5}$/.test(clean)) {
      throw new Error("prefix must be 5 hex characters");
    }
    const bucket = this.byPrefix.get(clean);
    if (!bucket) {
      return [];
    }
    return Array.from(bucket.entries()).map(([suffix, count]) => ({ suffix, count }));
  }
  formatRangeResponse(prefix) {
    const rows = this.lookupPrefix(prefix);
    const lines = [];
    for (const row of rows) {
      lines.push(row.suffix + ":" + row.count);
    }
    return lines.join("\n");
  }
  prefixCount() {
    return this.byPrefix.size;
  }
}
export function buildDefaultBreachCorpus() {
  const corpus = new LocalBreachCorpus();
  COMMON_PASSWORDS.forEach((password, index) => {
    const simulatedCount = Math.max(1, 1000000 - index * 7000);
    corpus.add(password, simulatedCount);
  });
  return corpus;
}
export function parseRangeResponse(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) {
      continue;
    }
    const colon = clean.lastIndexOf(":");
    if (colon < 0) {
      continue;
    }
    const suffix = clean.slice(0, colon).toUpperCase();
    const count = Number(clean.slice(colon + 1));
    if (/^[0-9A-F]+$/.test(suffix) && Number.isFinite(count)) {
      rows.push({ suffix, count });
    }
  }
  return rows;
}
export function checkPasswordBreach(password, corpus) {
  const activeCorpus = corpus || buildDefaultBreachCorpus();
  const parts = sha1PrefixSuffix(password);
  const rangeResponse = activeCorpus.formatRangeResponse(parts.prefix);
  const candidates = parseRangeResponse(rangeResponse);
  let foundCount = 0;
  for (const candidate of candidates) {
    if (candidate.suffix === parts.suffix) {
      foundCount = candidate.count;
      break;
    }
  }
  return {
    breached: foundCount > 0,
    count: foundCount,
    prefixSent: parts.prefix,
    suffixKeptLocal: parts.suffix,
    candidatesReturned: candidates.length,
    kAnonymityNote: "only the 5 character sha1 prefix leaves the client in a real deployment",
  };
}
export function checkEntriesForBreaches(entries, corpus) {
  const activeCorpus = corpus || buildDefaultBreachCorpus();
  const results = [];
  for (const entry of entries) {
    if (!entry.password) {
      continue;
    }
    const result = checkPasswordBreach(entry.password, activeCorpus);
    results.push({ id: entry.id, title: entry.title, breached: result.breached, count: result.count });
  }
  return results.sort((a, b) => b.count - a.count);
}
export function breachRiskLevel(count) {
  if (count <= 0) {
    return "none";
  }
  if (count < 10) {
    return "low";
  }
  if (count < 1000) {
    return "medium";
  }
  if (count < 100000) {
    return "high";
  }
  return "critical";
}
