import { sha256Hex, bytesToHex, randomBytes } from "../stdlib/crypto.mjs";
import { serr, assertNonEmptyString, normalizeClock, redactObject, safeJsonClone } from "./errors.mjs";
export const AUDIT_CATEGORIES = Object.freeze([
  "auth", "user", "group", "session", "acl", "sandbox", "crypto", "totp", "ratelimit", "system",
]);
export const AUDIT_SEVERITIES = Object.freeze(["debug", "info", "notice", "warning", "alert", "critical"]);
const SEVERITY_RANK = { debug: 0, info: 1, notice: 2, warning: 3, alert: 4, critical: 5 };
const SENSITIVE_KEYS = ["password", "secret", "token", "salt", "hash", "code", "key", "credential"];
export const GENESIS_HASH = "0".repeat(64);
export function canonicalAuditPayload(entry) {
  const detail = entry.detail ?? {};
  const keys = Object.keys(detail).sort();
  const detailPart = keys.map((key) => `${key}=${JSON.stringify(detail[key])}`).join("&");
  return [
    entry.seq,
    entry.at,
    entry.category,
    entry.event,
    entry.actor ?? "",
    entry.target ?? "",
    entry.outcome ?? "",
    entry.severity,
    detailPart,
    entry.prevHash,
  ].join("|");
}
export function hashAuditEntry(entry) {
  return sha256Hex(canonicalAuditPayload(entry));
}
function csvCell(value) {
  const text = value === undefined || value === null ? "" : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}
export class AuditLog {
  constructor(options = {}) {
    this.now = normalizeClock(options.now);
    this.maxEntries = options.maxEntries ?? 100000;
    if (!Number.isInteger(this.maxEntries) || this.maxEntries < 10) {
      throw serr("EINVAL", "audit maxEntries must be an integer >= 10");
    }
    this.entries = [];
    this.nextSeq = 1;
    this.anchorHash = GENESIS_HASH;
    this.anchorSeq = 0;
    this.dropped = 0;
    this.listeners = new Set();
    this.id = options.id ?? bytesToHex(randomBytes(6));
  }
  onEntry(listener) {
    if (typeof listener !== "function") throw serr("EINVAL", "audit listener must be a function");
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  get length() {
    return this.entries.length;
  }
  get headHash() {
    if (this.entries.length === 0) return this.anchorHash;
    return this.entries[this.entries.length - 1].hash;
  }
  record(category, event, options = {}) {
    if (!AUDIT_CATEGORIES.includes(category)) throw serr("EINVAL", `unknown audit category ${category}`);
    assertNonEmptyString(event, "audit event", 128);
    const severity = options.severity ?? "info";
    if (!AUDIT_SEVERITIES.includes(severity)) throw serr("EINVAL", `unknown audit severity ${severity}`);
    const entry = {
      seq: this.nextSeq++,
      at: options.at ?? this.now(),
      category,
      event,
      actor: options.actor ?? null,
      target: options.target ?? null,
      outcome: options.outcome ?? null,
      severity,
      detail: redactObject(safeJsonClone(options.detail ?? {}), SENSITIVE_KEYS),
      prevHash: this.headHash,
      hash: null,
    };
    entry.hash = hashAuditEntry(entry);
    this.entries.push(entry);
    this._trim();
    for (const listener of this.listeners) {
      try {
        listener(safeJsonClone(entry));
      } catch {
        this.dropped++;
      }
    }
    return safeJsonClone(entry);
  }
  _trim() {
    while (this.entries.length > this.maxEntries) {
      const removed = this.entries.shift();
      this.anchorHash = removed.hash;
      this.anchorSeq = removed.seq;
      this.dropped++;
    }
  }
  auth(event, options = {}) {
    return this.record("auth", event, options);
  }
  acl(event, options = {}) {
    return this.record("acl", event, options);
  }
  sandbox(event, options = {}) {
    return this.record("sandbox", event, options);
  }
  session(event, options = {}) {
    return this.record("session", event, options);
  }
  verify(entries = this.entries, anchorHash = this.anchorHash, anchorSeq = this.anchorSeq) {
    let prevHash = anchorHash;
    let expectedSeq = anchorSeq + 1;
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (entry.seq !== expectedSeq) {
        return { ok: false, index, seq: entry.seq, reason: `sequence gap: expected ${expectedSeq}` };
      }
      if (entry.prevHash !== prevHash) {
        return { ok: false, index, seq: entry.seq, reason: "prevHash does not match previous entry hash" };
      }
      const recomputed = hashAuditEntry(entry);
      if (recomputed !== entry.hash) {
        return { ok: false, index, seq: entry.seq, reason: "entry hash mismatch (tampered or corrupted)" };
      }
      prevHash = entry.hash;
      expectedSeq++;
    }
    return { ok: true, checked: entries.length, headHash: prevHash, anchorSeq };
  }
  query(filter = {}) {
    const {
      category, event, actor, target, outcome, minSeverity,
      since, until, search, limit = 1000, offset = 0, newestFirst = false,
    } = filter;
    if (category !== undefined && !AUDIT_CATEGORIES.includes(category)) {
      throw serr("EINVAL", `unknown audit category ${category}`);
    }
    if (minSeverity !== undefined && !AUDIT_SEVERITIES.includes(minSeverity)) {
      throw serr("EINVAL", `unknown audit severity ${minSeverity}`);
    }
    const needle = search === undefined ? null : String(search).toLowerCase();
    const matched = [];
    for (const entry of this.entries) {
      if (category !== undefined && entry.category !== category) continue;
      if (event !== undefined && entry.event !== event) continue;
      if (actor !== undefined && entry.actor !== actor) continue;
      if (target !== undefined && entry.target !== target) continue;
      if (outcome !== undefined && entry.outcome !== outcome) continue;
      if (minSeverity !== undefined && SEVERITY_RANK[entry.severity] < SEVERITY_RANK[minSeverity]) continue;
      if (since !== undefined && entry.at < since) continue;
      if (until !== undefined && entry.at > until) continue;
      if (needle !== null) {
        const haystack = JSON.stringify(entry).toLowerCase();
        if (!haystack.includes(needle)) continue;
      }
      matched.push(entry);
    }
    const ordered = newestFirst ? matched.reverse() : matched;
    const page = ordered.slice(offset, offset + limit);
    return { total: matched.length, offset, limit, entries: safeJsonClone(page) };
  }
  countBy(field) {
    if (!["category", "event", "actor", "outcome", "severity"].includes(field)) {
      throw serr("EINVAL", `cannot count audit entries by ${field}`);
    }
    const counts = {};
    for (const entry of this.entries) {
      const key = entry[field] ?? "(none)";
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }
  failuresSince(since) {
    return this.entries.filter((entry) => entry.at >= since && entry.outcome === "failure").length;
  }
  lastEvent(category, event) {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i];
      if (entry.category === category && entry.event === event) return safeJsonClone(entry);
    }
    return null;
  }
  checkpoint() {
    return {
      logId: this.id,
      anchorSeq: this.entries.length ? this.entries[this.entries.length - 1].seq : this.anchorSeq,
      headHash: this.headHash,
      entries: this.entries.length,
      dropped: this.dropped,
      at: this.now(),
    };
  }
  exportJson(filter = {}) {
    const { entries } = this.query({ ...filter, limit: Number.MAX_SAFE_INTEGER });
    return JSON.stringify({
      format: "templeos-paw-audit/1",
      logId: this.id,
      exportedAt: this.now(),
      anchorHash: this.anchorHash,
      anchorSeq: this.anchorSeq,
      headHash: this.headHash,
      entries,
    }, null, 2);
  }
  exportCsv(filter = {}) {
    const { entries } = this.query({ ...filter, limit: Number.MAX_SAFE_INTEGER });
    const header = ["seq", "at", "iso", "category", "event", "actor", "target", "outcome", "severity", "prevHash", "hash", "detail"];
    const lines = [header.join(",")];
    for (const entry of entries) {
      lines.push([
        entry.seq,
        entry.at,
        new Date(entry.at).toISOString(),
        entry.category,
        entry.event,
        entry.actor,
        entry.target,
        entry.outcome,
        entry.severity,
        entry.prevHash,
        entry.hash,
        JSON.stringify(entry.detail),
      ].map(csvCell).join(","));
    }
    return lines.join("\n") + "\n";
  }
  exportText(filter = {}) {
    const { entries } = this.query({ ...filter, limit: Number.MAX_SAFE_INTEGER });
    const lines = [];
    for (const entry of entries) {
      const iso = new Date(entry.at).toISOString();
      const actor = entry.actor ?? "-";
      const target = entry.target ?? "-";
      const outcome = entry.outcome ?? "-";
      lines.push(`#${entry.seq} ${iso} [${entry.severity}] ${entry.category}.${entry.event} actor=${actor} target=${target} outcome=${outcome} hash=${entry.hash.slice(0, 12)}`);
    }
    return lines.join("\n") + (lines.length ? "\n" : "");
  }
  static importJson(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw serr("EINVAL", "audit export is not valid JSON");
    }
    if (!data || data.format !== "templeos-paw-audit/1" || !Array.isArray(data.entries)) {
      throw serr("EINVAL", "audit export format not recognised");
    }
    const log = new AuditLog({ id: data.logId });
    log.anchorHash = data.anchorHash ?? GENESIS_HASH;
    log.anchorSeq = data.anchorSeq ?? 0;
    log.entries = data.entries;
    log.nextSeq = (data.entries.length ? data.entries[data.entries.length - 1].seq : log.anchorSeq) + 1;
    const check = log.verify();
    if (!check.ok) throw serr("EINTEGRITY", `imported audit log failed verification: ${check.reason}`, check);
    if (data.headHash && data.headHash !== log.headHash) {
      throw serr("EINTEGRITY", "imported audit head hash does not match entries");
    }
    return log;
  }
  serialize() {
    return {
      id: this.id,
      anchorHash: this.anchorHash,
      anchorSeq: this.anchorSeq,
      nextSeq: this.nextSeq,
      dropped: this.dropped,
      maxEntries: this.maxEntries,
      entries: safeJsonClone(this.entries),
    };
  }
  static deserialize(data, options = {}) {
    if (!data || !Array.isArray(data.entries)) throw serr("EINVAL", "corrupt audit snapshot");
    const log = new AuditLog({ ...options, id: data.id, maxEntries: data.maxEntries });
    log.anchorHash = data.anchorHash ?? GENESIS_HASH;
    log.anchorSeq = data.anchorSeq ?? 0;
    log.entries = safeJsonClone(data.entries);
    log.nextSeq = data.nextSeq ?? (log.entries.length + 1);
    log.dropped = data.dropped ?? 0;
    const check = log.verify();
    if (!check.ok && options.allowBroken !== true) {
      throw serr("EINTEGRITY", `audit snapshot failed verification: ${check.reason}`, check);
    }
    return log;
  }
  stats() {
    return {
      id: this.id,
      entries: this.entries.length,
      dropped: this.dropped,
      anchorSeq: this.anchorSeq,
      headHash: this.headHash,
      byCategory: this.countBy("category"),
      bySeverity: this.countBy("severity"),
      byOutcome: this.countBy("outcome"),
      firstAt: this.entries.length ? this.entries[0].at : null,
      lastAt: this.entries.length ? this.entries[this.entries.length - 1].at : null,
    };
  }
}
export function verifyAuditExport(text) {
  try {
    const log = AuditLog.importJson(text);
    return { ok: true, entries: log.length, headHash: log.headHash };
  } catch (error) {
    return { ok: false, reason: error.message, code: error.code ?? "EINVAL" };
  }
}
