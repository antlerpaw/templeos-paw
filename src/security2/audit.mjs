import { bytesToHex, maskSecret, newId, utf8Encode } from "./bytes.mjs";
import { sha256 } from "./sha256.mjs";
export const AUDIT_EVENT_TYPES = [
  "vault_created",
  "vault_unlocked",
  "vault_locked",
  "vault_auto_locked",
  "unlock_failed",
  "entry_created",
  "entry_updated",
  "entry_deleted",
  "entry_restored",
  "entry_viewed",
  "password_copied",
  "folder_created",
  "folder_deleted",
  "export_created",
  "import_completed",
  "share_created",
  "share_accepted",
  "share_revoked",
  "recovery_kit_created",
  "recovery_used",
  "master_password_changed",
  "breach_check",
  "clipboard_cleared",
  "settings_changed",
];
export function canonicalJson(value) {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const parts = [];
    for (const item of value) {
      parts.push(canonicalJson(item));
    }
    return "[" + parts.join(",") + "]";
  }
  const keys = Object.keys(value).sort();
  const parts = [];
  for (const key of keys) {
    parts.push(JSON.stringify(key) + ":" + canonicalJson(value[key]));
  }
  return "{" + parts.join(",") + "}";
}
export function auditEntryHash(entry) {
  const material = {
    index: entry.index,
    timestamp: entry.timestamp,
    type: entry.type,
    actor: entry.actor,
    details: entry.details,
    previousHash: entry.previousHash,
  };
  return bytesToHex(sha256(utf8Encode(canonicalJson(material))));
}
export class AuditLog {
  constructor(options) {
    const opts = options || {};
    this.entries = [];
    this.now = opts.now || (() => Date.now());
    this.rng = opts.rng;
    this.maxEntries = opts.maxEntries || 10000;
  }
  append(type, details, actor) {
    if (!AUDIT_EVENT_TYPES.includes(type)) {
      throw new Error("unknown audit event type: " + type);
    }
    const previous = this.entries.length > 0 ? this.entries[this.entries.length - 1] : null;
    const entry = {
      id: newId(this.rng),
      index: this.entries.length,
      timestamp: this.now(),
      type,
      actor: actor || "owner",
      details: details || {},
      previousHash: previous ? previous.hash : "0".repeat(64),
      hash: "",
    };
    entry.hash = auditEntryHash(entry);
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
      this.reindex();
    }
    return entry;
  }
  reindex() {
    for (let i = 0; i < this.entries.length; i++) {
      this.entries[i].index = i;
      if (i > 0) {
        this.entries[i].previousHash = this.entries[i - 1].hash;
      }
      this.entries[i].hash = auditEntryHash(this.entries[i]);
    }
  }
  verify() {
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      if (entry.index !== i) {
        return { valid: false, brokenAt: i, reason: "index mismatch" };
      }
      const expectedPrevious = i === 0 ? "0".repeat(64) : this.entries[i - 1].hash;
      if (entry.previousHash !== expectedPrevious) {
        return { valid: false, brokenAt: i, reason: "previous hash mismatch" };
      }
      const recomputed = auditEntryHash(entry);
      if (recomputed !== entry.hash) {
        return { valid: false, brokenAt: i, reason: "hash mismatch" };
      }
    }
    return { valid: true, brokenAt: null, reason: "" };
  }
  list(filter) {
    const opts = filter || {};
    let out = this.entries.slice();
    if (opts.type) {
      out = out.filter((entry) => entry.type === opts.type);
    }
    if (opts.actor) {
      out = out.filter((entry) => entry.actor === opts.actor);
    }
    if (opts.since !== undefined) {
      out = out.filter((entry) => entry.timestamp >= opts.since);
    }
    if (opts.until !== undefined) {
      out = out.filter((entry) => entry.timestamp <= opts.until);
    }
    if (opts.limit !== undefined) {
      out = out.slice(-opts.limit);
    }
    return out;
  }
  countByType() {
    const counts = {};
    for (const entry of this.entries) {
      counts[entry.type] = (counts[entry.type] || 0) + 1;
    }
    return counts;
  }
  lastOfType(type) {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (this.entries[i].type === type) {
        return this.entries[i];
      }
    }
    return null;
  }
  toJSON() {
    return { entries: this.entries.map((entry) => ({ ...entry })) };
  }
  static fromJSON(data, options) {
    const log = new AuditLog(options);
    if (data && Array.isArray(data.entries)) {
      log.entries = data.entries.map((entry) => ({ ...entry }));
    }
    return log;
  }
  exportText() {
    const lines = [];
    for (const entry of this.entries) {
      const when = new Date(entry.timestamp).toISOString();
      lines.push(entry.index + " " + when + " " + entry.type + " " + entry.actor + " " + entry.hash.slice(0, 12));
    }
    return lines.join("\n");
  }
}
export class SimulatedClipboard {
  constructor(options) {
    const opts = options || {};
    this.now = opts.now || (() => Date.now());
    this.defaultTimeoutMs = opts.timeoutMs === undefined ? 30000 : opts.timeoutMs;
    this.value = null;
    this.copiedAt = null;
    this.expiresAt = null;
    this.history = [];
    this.onClear = opts.onClear || null;
  }
  copy(text, timeoutMs) {
    if (typeof text !== "string") {
      throw new TypeError("clipboard text must be a string");
    }
    const timeout = timeoutMs === undefined ? this.defaultTimeoutMs : timeoutMs;
    this.value = text;
    this.copiedAt = this.now();
    this.expiresAt = timeout > 0 ? this.copiedAt + timeout : null;
    this.history.push({ masked: maskSecret(text), copiedAt: this.copiedAt, length: text.length });
    return { copiedAt: this.copiedAt, expiresAt: this.expiresAt };
  }
  paste() {
    this.tick();
    return this.value;
  }
  peekMasked() {
    this.tick();
    if (this.value === null) {
      return null;
    }
    return maskSecret(this.value);
  }
  tick() {
    if (this.value !== null && this.expiresAt !== null && this.now() >= this.expiresAt) {
      this.clear("timeout");
      return true;
    }
    return false;
  }
  remainingMs() {
    if (this.value === null || this.expiresAt === null) {
      return null;
    }
    return Math.max(0, this.expiresAt - this.now());
  }
  clear(reason) {
    const hadValue = this.value !== null;
    this.value = null;
    this.copiedAt = null;
    this.expiresAt = null;
    if (hadValue && this.onClear) {
      this.onClear(reason || "manual");
    }
    return hadValue;
  }
  isEmpty() {
    this.tick();
    return this.value === null;
  }
}
