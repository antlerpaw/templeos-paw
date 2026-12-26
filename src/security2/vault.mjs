import { base64ToBytes, bytesToBase64, cloneBytes, constantTimeEqual, maskSecret, newId, randomBytes, utf8Decode, utf8Encode, wipeBytes } from "./bytes.mjs";
import { openWithKey, sealWithKey } from "./chacha.mjs";
import { deriveMasterKey, hkdfSha256 } from "./kdf.mjs";
import { AuditLog, SimulatedClipboard } from "./audit.mjs";
import { estimateStrength } from "./generator.mjs";
export const VAULT_FORMAT = "templeos-paw-vault";
export const VAULT_VERSION = 2;
export const ENTRY_TYPES = [
  "login",
  "card",
  "identity",
  "note",
  "ssh_key",
  "api_token",
  "wifi",
  "bank",
  "license",
  "other",
];
export function normalizeTags(tags) {
  if (!tags) {
    return [];
  }
  const raw = Array.isArray(tags) ? tags : String(tags).split(",");
  const out = [];
  for (const tag of raw) {
    const clean = String(tag).trim().toLowerCase();
    if (clean && !out.includes(clean)) {
      out.push(clean);
    }
  }
  return out;
}
export function normalizeUrl(url) {
  if (!url) {
    return "";
  }
  let clean = String(url).trim();
  if (clean && !/^[a-z][a-z0-9+.-]*:\/\//i.test(clean)) {
    clean = "https://" + clean;
  }
  return clean;
}
export function extractDomain(url) {
  const normalized = normalizeUrl(url);
  const match = normalized.match(/^[a-z][a-z0-9+.-]*:\/\/([^/:?#]+)/i);
  if (!match) {
    return "";
  }
  return match[1].toLowerCase().replace(/^www\./, "");
}
export function validateEntryInput(input) {
  const errors = [];
  if (!input || typeof input !== "object") {
    return ["entry must be an object"];
  }
  if (!input.title || String(input.title).trim().length === 0) {
    errors.push("title is required");
  }
  if (input.title && String(input.title).length > 200) {
    errors.push("title too long");
  }
  if (input.type && !ENTRY_TYPES.includes(input.type)) {
    errors.push("unknown entry type");
  }
  if (input.password && String(input.password).length > 1024) {
    errors.push("password too long");
  }
  if (input.notes && String(input.notes).length > 10000) {
    errors.push("notes too long");
  }
  if (input.totpSecret && String(input.totpSecret).length > 256) {
    errors.push("totp secret too long");
  }
  return errors;
}
export function createEntryRecord(input, context) {
  const errors = validateEntryInput(input);
  if (errors.length > 0) {
    throw new Error("invalid entry: " + errors.join("; "));
  }
  const now = context.now();
  return {
    id: input.id || newId(context.rng),
    type: input.type || "login",
    title: String(input.title).trim(),
    username: input.username ? String(input.username) : "",
    password: input.password ? String(input.password) : "",
    url: normalizeUrl(input.url || ""),
    domain: extractDomain(input.url || ""),
    notes: input.notes ? String(input.notes) : "",
    totpSecret: input.totpSecret ? String(input.totpSecret) : "",
    folderId: input.folderId || null,
    tags: normalizeTags(input.tags),
    favorite: Boolean(input.favorite),
    customFields: Array.isArray(input.customFields) ? input.customFields.map((field) => ({ name: String(field.name || ""), value: String(field.value || ""), hidden: Boolean(field.hidden) })) : [],
    passwordHistory: [],
    createdAt: input.createdAt || now,
    updatedAt: now,
    lastUsedAt: null,
    expiresAt: input.expiresAt || null,
    deletedAt: null,
  };
}
export function publicEntryView(entry) {
  return {
    id: entry.id,
    type: entry.type,
    title: entry.title,
    username: entry.username,
    passwordMasked: entry.password ? maskSecret(entry.password) : "",
    url: entry.url,
    domain: entry.domain,
    folderId: entry.folderId,
    tags: entry.tags.slice(),
    favorite: entry.favorite,
    hasTotp: Boolean(entry.totpSecret),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    lastUsedAt: entry.lastUsedAt,
    expiresAt: entry.expiresAt,
    deletedAt: entry.deletedAt,
  };
}
export function fuzzyScore(query, text) {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) {
    return 0;
  }
  if (t === q) {
    return 100;
  }
  if (t.startsWith(q)) {
    return 80;
  }
  const index = t.indexOf(q);
  if (index >= 0) {
    return 60 - Math.min(20, index);
  }
  let score = 0;
  let position = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, position);
    if (found < 0) {
      return 0;
    }
    score += found === position ? 3 : 1;
    position = found + 1;
  }
  return score;
}
export function defaultKdfParams() {
  return { method: "scrypt-lite", N: 1024, r: 8, p: 1, keyLength: 32 };
}
export class Vault {
  constructor(options) {
    const opts = options || {};
    this.now = opts.now || (() => Date.now());
    this.rng = opts.rng;
    this.autoLockMs = opts.autoLockMs === undefined ? 5 * 60 * 1000 : opts.autoLockMs;
    this.clipboard = opts.clipboard || new SimulatedClipboard({ now: this.now });
    this.audit = new AuditLog({ now: this.now, rng: this.rng });
    this.locked = true;
    this.vaultKey = null;
    this.salt = null;
    this.kdfParams = defaultKdfParams();
    this.wrappedKey = null;
    this.recoveryWrappedKey = null;
    this.name = opts.name || "my vault";
    this.createdAt = null;
    this.lastActivityAt = null;
    this.failedUnlocks = 0;
    this.data = null;
  }
  emptyData() {
    return { entries: [], folders: [], shares: [], settings: { autoLockMs: this.autoLockMs, clipboardTimeoutMs: 30000 } };
  }
  create(masterPassword, options) {
    const opts = options || {};
    if (!masterPassword || String(masterPassword).length < 8) {
      throw new Error("master password must be at least 8 characters");
    }
    this.salt = opts.salt ? cloneBytes(opts.salt) : randomBytes(16, this.rng);
    this.kdfParams = opts.kdfParams || defaultKdfParams();
    this.vaultKey = opts.vaultKey ? cloneBytes(opts.vaultKey) : randomBytes(32, this.rng);
    const kek = deriveMasterKey(masterPassword, this.salt, this.kdfParams);
    const wrapNonce = randomBytes(24, this.rng);
    this.wrappedKey = sealWithKey(kek, wrapNonce, this.vaultKey, utf8Encode("vault-key-wrap"));
    wipeBytes(kek);
    this.data = this.emptyData();
    this.createdAt = this.now();
    this.locked = false;
    this.lastActivityAt = this.now();
    this.audit.append("vault_created", { name: this.name });
    return this;
  }
  isLocked() {
    this.checkAutoLock();
    return this.locked;
  }
  touch() {
    this.lastActivityAt = this.now();
  }
  checkAutoLock() {
    if (this.locked) {
      return false;
    }
    if (this.autoLockMs > 0 && this.lastActivityAt !== null && this.now() - this.lastActivityAt >= this.autoLockMs) {
      this.lock("auto");
      return true;
    }
    return false;
  }
  requireUnlocked() {
    this.checkAutoLock();
    if (this.locked || !this.data) {
      throw new Error("vault is locked");
    }
  }
  lock(reason) {
    if (this.vaultKey) {
      wipeBytes(this.vaultKey);
    }
    this.vaultKey = null;
    this.data = null;
    this.locked = true;
    this.clipboard.clear("vault-lock");
    this.audit.append(reason === "auto" ? "vault_auto_locked" : "vault_locked", {});
    return this;
  }
  unlock(masterPassword) {
    if (!this.salt || !this.wrappedKey || !this.encryptedData) {
      throw new Error("vault has no encrypted payload to unlock");
    }
    const kek = deriveMasterKey(masterPassword, this.salt, this.kdfParams);
    let vaultKey = null;
    try {
      vaultKey = openWithKey(kek, this.wrappedKey, utf8Encode("vault-key-wrap"));
    } catch (error) {
      wipeBytes(kek);
      this.failedUnlocks++;
      this.audit.append("unlock_failed", { attempts: this.failedUnlocks });
      throw new Error("invalid master password");
    }
    wipeBytes(kek);
    let plain = null;
    try {
      plain = openWithKey(vaultKey, this.encryptedData, utf8Encode("vault-data"));
    } catch (error) {
      wipeBytes(vaultKey);
      this.failedUnlocks++;
      this.audit.append("unlock_failed", { attempts: this.failedUnlocks });
      throw new Error("vault data authentication failed");
    }
    const parsed = JSON.parse(utf8Decode(plain));
    this.vaultKey = vaultKey;
    this.data = parsed.data;
    this.audit = AuditLog.fromJSON(parsed.audit, { now: this.now, rng: this.rng });
    this.locked = false;
    this.failedUnlocks = 0;
    this.lastActivityAt = this.now();
    this.audit.append("vault_unlocked", {});
    return this;
  }
  serialize() {
    this.requireUnlocked();
    const payload = { data: this.data, audit: this.audit.toJSON() };
    const plain = utf8Encode(JSON.stringify(payload));
    const nonce = randomBytes(24, this.rng);
    this.encryptedData = sealWithKey(this.vaultKey, nonce, plain, utf8Encode("vault-data"));
    return {
      format: VAULT_FORMAT,
      version: VAULT_VERSION,
      name: this.name,
      createdAt: this.createdAt,
      kdf: this.kdfParams,
      salt: bytesToBase64(this.salt),
      wrappedKey: bytesToBase64(this.wrappedKey),
      recoveryWrappedKey: this.recoveryWrappedKey ? bytesToBase64(this.recoveryWrappedKey) : null,
      data: bytesToBase64(this.encryptedData),
    };
  }
  serializeToString() {
    return JSON.stringify(this.serialize(), null, 2);
  }
  static fromSerialized(serialized, options) {
    const parsed = typeof serialized === "string" ? JSON.parse(serialized) : serialized;
    if (!parsed || parsed.format !== VAULT_FORMAT) {
      throw new Error("not a templeos-paw vault file");
    }
    if (parsed.version !== VAULT_VERSION) {
      throw new Error("unsupported vault version: " + parsed.version);
    }
    const vault = new Vault(options);
    vault.name = parsed.name || "my vault";
    vault.createdAt = parsed.createdAt || null;
    vault.kdfParams = parsed.kdf;
    vault.salt = base64ToBytes(parsed.salt);
    vault.wrappedKey = base64ToBytes(parsed.wrappedKey);
    vault.recoveryWrappedKey = parsed.recoveryWrappedKey ? base64ToBytes(parsed.recoveryWrappedKey) : null;
    vault.encryptedData = base64ToBytes(parsed.data);
    vault.locked = true;
    return vault;
  }
  static open(serialized, masterPassword, options) {
    const vault = Vault.fromSerialized(serialized, options);
    vault.unlock(masterPassword);
    return vault;
  }
  changeMasterPassword(oldPassword, newPassword) {
    this.requireUnlocked();
    if (!newPassword || String(newPassword).length < 8) {
      throw new Error("new master password must be at least 8 characters");
    }
    const oldKek = deriveMasterKey(oldPassword, this.salt, this.kdfParams);
    let check = null;
    try {
      check = openWithKey(oldKek, this.wrappedKey, utf8Encode("vault-key-wrap"));
    } catch (error) {
      wipeBytes(oldKek);
      throw new Error("invalid current master password");
    }
    wipeBytes(oldKek);
    if (!constantTimeEqual(check, this.vaultKey)) {
      wipeBytes(check);
      throw new Error("vault key mismatch");
    }
    wipeBytes(check);
    this.salt = randomBytes(16, this.rng);
    const newKek = deriveMasterKey(newPassword, this.salt, this.kdfParams);
    this.wrappedKey = sealWithKey(newKek, randomBytes(24, this.rng), this.vaultKey, utf8Encode("vault-key-wrap"));
    wipeBytes(newKek);
    this.audit.append("master_password_changed", {});
    this.touch();
    return this;
  }
  addFolder(name, parentId) {
    this.requireUnlocked();
    const clean = String(name || "").trim();
    if (!clean) {
      throw new Error("folder name is required");
    }
    const duplicate = this.data.folders.find((folder) => folder.name.toLowerCase() === clean.toLowerCase() && folder.parentId === (parentId || null));
    if (duplicate) {
      throw new Error("folder already exists");
    }
    const folder = { id: newId(this.rng), name: clean, parentId: parentId || null, createdAt: this.now() };
    this.data.folders.push(folder);
    this.audit.append("folder_created", { folderId: folder.id, name: clean });
    this.touch();
    return folder;
  }
  listFolders() {
    this.requireUnlocked();
    return this.data.folders.map((folder) => ({ ...folder, entryCount: this.data.entries.filter((entry) => entry.folderId === folder.id && !entry.deletedAt).length }));
  }
  renameFolder(folderId, name) {
    this.requireUnlocked();
    const folder = this.data.folders.find((item) => item.id === folderId);
    if (!folder) {
      throw new Error("folder not found");
    }
    folder.name = String(name).trim();
    this.touch();
    return folder;
  }
  deleteFolder(folderId, moveEntriesTo) {
    this.requireUnlocked();
    const index = this.data.folders.findIndex((item) => item.id === folderId);
    if (index < 0) {
      throw new Error("folder not found");
    }
    for (const entry of this.data.entries) {
      if (entry.folderId === folderId) {
        entry.folderId = moveEntriesTo || null;
      }
    }
    this.data.folders.splice(index, 1);
    this.audit.append("folder_deleted", { folderId });
    this.touch();
    return true;
  }
  addEntry(input) {
    this.requireUnlocked();
    const entry = createEntryRecord(input, { now: this.now, rng: this.rng });
    if (entry.folderId && !this.data.folders.some((folder) => folder.id === entry.folderId)) {
      throw new Error("folder not found for entry");
    }
    this.data.entries.push(entry);
    this.audit.append("entry_created", { entryId: entry.id, title: entry.title });
    this.touch();
    return entry;
  }
  getEntry(entryId) {
    this.requireUnlocked();
    const entry = this.data.entries.find((item) => item.id === entryId);
    if (!entry) {
      throw new Error("entry not found");
    }
    return entry;
  }
  updateEntry(entryId, patch) {
    this.requireUnlocked();
    const entry = this.getEntry(entryId);
    const merged = { ...entry, ...patch, id: entry.id };
    const errors = validateEntryInput(merged);
    if (errors.length > 0) {
      throw new Error("invalid entry: " + errors.join("; "));
    }
    if (patch.password !== undefined && patch.password !== entry.password && entry.password) {
      entry.passwordHistory.push({ password: entry.password, changedAt: this.now() });
      if (entry.passwordHistory.length > 10) {
        entry.passwordHistory.splice(0, entry.passwordHistory.length - 10);
      }
    }
    const fields = ["type", "title", "username", "password", "notes", "totpSecret", "folderId", "favorite", "expiresAt"];
    for (const field of fields) {
      if (patch[field] !== undefined) {
        entry[field] = patch[field];
      }
    }
    if (patch.url !== undefined) {
      entry.url = normalizeUrl(patch.url);
      entry.domain = extractDomain(patch.url);
    }
    if (patch.tags !== undefined) {
      entry.tags = normalizeTags(patch.tags);
    }
    if (patch.customFields !== undefined) {
      entry.customFields = patch.customFields;
    }
    entry.updatedAt = this.now();
    this.audit.append("entry_updated", { entryId, title: entry.title });
    this.touch();
    return entry;
  }
  deleteEntry(entryId, permanent) {
    this.requireUnlocked();
    const index = this.data.entries.findIndex((item) => item.id === entryId);
    if (index < 0) {
      throw new Error("entry not found");
    }
    if (permanent) {
      this.data.entries.splice(index, 1);
    } else {
      this.data.entries[index].deletedAt = this.now();
    }
    this.audit.append("entry_deleted", { entryId, permanent: Boolean(permanent) });
    this.touch();
    return true;
  }
  restoreEntry(entryId) {
    this.requireUnlocked();
    const entry = this.getEntry(entryId);
    entry.deletedAt = null;
    entry.updatedAt = this.now();
    this.audit.append("entry_restored", { entryId });
    this.touch();
    return entry;
  }
  listEntries(options) {
    this.requireUnlocked();
    const opts = options || {};
    let out = this.data.entries.slice();
    if (!opts.includeDeleted) {
      out = out.filter((entry) => !entry.deletedAt);
    }
    if (opts.folderId !== undefined) {
      out = out.filter((entry) => entry.folderId === opts.folderId);
    }
    if (opts.tag) {
      out = out.filter((entry) => entry.tags.includes(String(opts.tag).toLowerCase()));
    }
    if (opts.type) {
      out = out.filter((entry) => entry.type === opts.type);
    }
    if (opts.favoritesOnly) {
      out = out.filter((entry) => entry.favorite);
    }
    const sortBy = opts.sortBy || "title";
    out.sort((a, b) => {
      if (sortBy === "updatedAt") {
        return b.updatedAt - a.updatedAt;
      }
      if (sortBy === "createdAt") {
        return b.createdAt - a.createdAt;
      }
      return a.title.localeCompare(b.title);
    });
    return opts.publicView ? out.map(publicEntryView) : out;
  }
  search(query, options) {
    this.requireUnlocked();
    const opts = options || {};
    const scored = [];
    for (const entry of this.data.entries) {
      if (entry.deletedAt && !opts.includeDeleted) {
        continue;
      }
      let score = 0;
      score += fuzzyScore(query, entry.title) * 3;
      score += fuzzyScore(query, entry.username) * 2;
      score += fuzzyScore(query, entry.domain) * 2;
      score += fuzzyScore(query, entry.url);
      for (const tag of entry.tags) {
        score += fuzzyScore(query, tag) * 2;
      }
      if (score > 0) {
        scored.push({ entry, score });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const limited = opts.limit ? scored.slice(0, opts.limit) : scored;
    return limited.map((item) => item.entry);
  }
  findByDomain(domain) {
    this.requireUnlocked();
    const clean = String(domain).toLowerCase().replace(/^www\./, "");
    return this.data.entries.filter((entry) => !entry.deletedAt && (entry.domain === clean || entry.domain.endsWith("." + clean)));
  }
  allTags() {
    this.requireUnlocked();
    const counts = new Map();
    for (const entry of this.data.entries) {
      if (entry.deletedAt) {
        continue;
      }
      for (const tag of entry.tags) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count);
  }
  copyPassword(entryId, timeoutMs) {
    this.requireUnlocked();
    const entry = this.getEntry(entryId);
    entry.lastUsedAt = this.now();
    const result = this.clipboard.copy(entry.password, timeoutMs);
    this.audit.append("password_copied", { entryId, title: entry.title });
    this.touch();
    return result;
  }
  revealPassword(entryId) {
    this.requireUnlocked();
    const entry = this.getEntry(entryId);
    entry.lastUsedAt = this.now();
    this.audit.append("entry_viewed", { entryId, title: entry.title });
    this.touch();
    return entry.password;
  }
  duplicatePasswords() {
    this.requireUnlocked();
    const byPassword = new Map();
    for (const entry of this.data.entries) {
      if (entry.deletedAt || !entry.password) {
        continue;
      }
      if (!byPassword.has(entry.password)) {
        byPassword.set(entry.password, []);
      }
      byPassword.get(entry.password).push(entry);
    }
    const groups = [];
    for (const entries of byPassword.values()) {
      if (entries.length > 1) {
        groups.push(entries.map((entry) => ({ id: entry.id, title: entry.title })));
      }
    }
    return groups;
  }
  weakEntries(minScore) {
    this.requireUnlocked();
    const threshold = minScore === undefined ? 2 : minScore;
    const out = [];
    for (const entry of this.data.entries) {
      if (entry.deletedAt || !entry.password) {
        continue;
      }
      const strength = estimateStrength(entry.password, [entry.username, entry.title]);
      if (strength.score < threshold) {
        out.push({ id: entry.id, title: entry.title, score: strength.score, entropyBits: strength.entropyBits });
      }
    }
    return out.sort((a, b) => a.score - b.score);
  }
  expiringEntries(withinMs) {
    this.requireUnlocked();
    const horizon = this.now() + (withinMs === undefined ? 30 * 86400000 : withinMs);
    return this.data.entries.filter((entry) => !entry.deletedAt && entry.expiresAt && entry.expiresAt <= horizon);
  }
  stats() {
    this.requireUnlocked();
    const active = this.data.entries.filter((entry) => !entry.deletedAt);
    return {
      totalEntries: active.length,
      deletedEntries: this.data.entries.length - active.length,
      folders: this.data.folders.length,
      tags: this.allTags().length,
      favorites: active.filter((entry) => entry.favorite).length,
      withTotp: active.filter((entry) => entry.totpSecret).length,
      duplicateGroups: this.duplicatePasswords().length,
      weakEntries: this.weakEntries().length,
    };
  }
  deriveSubkey(label, length) {
    this.requireUnlocked();
    return hkdfSha256(this.vaultKey, null, utf8Encode(label), length || 32);
  }
}
