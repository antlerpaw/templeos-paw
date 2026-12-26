import { base64ToBytes, bytesToBase64, bytesToHex, newId, randomBytes, utf8Decode, utf8Encode, wipeBytes } from "./bytes.mjs";
import { openWithKey, sealWithKey } from "./chacha.mjs";
import { deriveMasterKey } from "./kdf.mjs";
import { sha256 } from "./sha256.mjs";
import { PASSPHRASE_WORDS, generatePassphrase } from "./generator.mjs";
export const SHARE_PERMISSIONS = [
  "view",
  "view_password",
  "edit",
  "reshare",
];
export function normalizePermissions(permissions) {
  const requested = permissions && permissions.length > 0 ? permissions : ["view"];
  const out = [];
  for (const permission of requested) {
    if (!SHARE_PERMISSIONS.includes(permission)) {
      throw new Error("unknown share permission: " + permission);
    }
    if (!out.includes(permission)) {
      out.push(permission);
    }
  }
  if (!out.includes("view")) {
    out.unshift("view");
  }
  return out;
}
export function createShare(vault, entryId, options) {
  const opts = options || {};
  vault.requireUnlocked();
  const entry = vault.getEntry(entryId);
  const sharePassword = opts.sharePassword || generatePassphrase({ words: 4, rng: opts.rng || vault.rng });
  const salt = randomBytes(16, opts.rng || vault.rng);
  const kdfParams = opts.kdfParams || { method: "scrypt-lite", N: 1024, r: 8, p: 1, keyLength: 32 };
  const key = deriveMasterKey(sharePassword, salt, kdfParams);
  const permissions = normalizePermissions(opts.permissions);
  const now = vault.now();
  const shareRecord = {
    id: newId(opts.rng || vault.rng),
    entryId: entry.id,
    recipient: opts.recipient || "anonymous",
    permissions,
    createdAt: now,
    expiresAt: opts.expiresInMs ? now + opts.expiresInMs : null,
    revokedAt: null,
    accessCount: 0,
    maxAccess: opts.maxAccess || null,
  };
  const payload = {
    entry: {
      title: entry.title,
      username: entry.username,
      password: permissions.includes("view_password") ? entry.password : "",
      url: entry.url,
      notes: entry.notes,
      totpSecret: permissions.includes("view_password") ? entry.totpSecret : "",
      tags: entry.tags,
      type: entry.type,
    },
    share: shareRecord,
  };
  const sealed = sealWithKey(key, randomBytes(24, opts.rng || vault.rng), utf8Encode(JSON.stringify(payload)), utf8Encode("shared-item"));
  wipeBytes(key);
  vault.data.shares.push(shareRecord);
  vault.audit.append("share_created", { shareId: shareRecord.id, entryId: entry.id, recipient: shareRecord.recipient });
  const envelope = {
    format: "templeos-paw-share",
    version: 1,
    shareId: shareRecord.id,
    kdf: kdfParams,
    salt: bytesToBase64(salt),
    data: bytesToBase64(sealed),
  };
  return { envelope: JSON.stringify(envelope, null, 2), sharePassword, share: shareRecord };
}
export function acceptShare(envelopeText, sharePassword, options) {
  const opts = options || {};
  const parsed = typeof envelopeText === "string" ? JSON.parse(envelopeText) : envelopeText;
  if (!parsed || parsed.format !== "templeos-paw-share") {
    throw new Error("not a share envelope");
  }
  const key = deriveMasterKey(sharePassword, base64ToBytes(parsed.salt), parsed.kdf);
  let plain = null;
  try {
    plain = openWithKey(key, base64ToBytes(parsed.data), utf8Encode("shared-item"));
  } catch (error) {
    wipeBytes(key);
    throw new Error("invalid share password");
  }
  wipeBytes(key);
  const payload = JSON.parse(utf8Decode(plain));
  const now = opts.now ? opts.now() : Date.now();
  if (payload.share.expiresAt && now > payload.share.expiresAt) {
    throw new Error("share has expired");
  }
  if (opts.revokedShareIds && opts.revokedShareIds.includes(payload.share.id)) {
    throw new Error("share has been revoked");
  }
  return payload;
}
export function importSharedEntry(vault, envelopeText, sharePassword) {
  const payload = acceptShare(envelopeText, sharePassword, { now: vault.now });
  const entry = vault.addEntry({
    title: payload.entry.title,
    username: payload.entry.username,
    password: payload.entry.password,
    url: payload.entry.url,
    notes: payload.entry.notes,
    totpSecret: payload.entry.totpSecret,
    tags: [...(payload.entry.tags || []), "shared"],
    type: payload.entry.type,
  });
  vault.audit.append("share_accepted", { shareId: payload.share.id, entryId: entry.id });
  return entry;
}
export function revokeShare(vault, shareId) {
  vault.requireUnlocked();
  const share = vault.data.shares.find((item) => item.id === shareId);
  if (!share) {
    throw new Error("share not found");
  }
  share.revokedAt = vault.now();
  vault.audit.append("share_revoked", { shareId });
  return share;
}
export function listShares(vault) {
  vault.requireUnlocked();
  return vault.data.shares.map((share) => ({ ...share, active: !share.revokedAt && (!share.expiresAt || vault.now() <= share.expiresAt) }));
}
export function recoveryChecksum(words) {
  const digest = sha256(utf8Encode(words.join("-")));
  const index = digest[0] % PASSPHRASE_WORDS.length;
  return PASSPHRASE_WORDS[index];
}
export function generateRecoveryCode(options) {
  const opts = options || {};
  const wordCount = opts.words === undefined ? 8 : opts.words;
  const words = [];
  for (let i = 0; i < wordCount; i++) {
    const bytes = randomBytes(2, opts.rng);
    const index = ((bytes[0] << 8) | bytes[1]) % PASSPHRASE_WORDS.length;
    words.push(PASSPHRASE_WORDS[index]);
  }
  const checksum = recoveryChecksum(words);
  const all = [...words, checksum];
  const grouped = [];
  for (let i = 0; i < all.length; i += 3) {
    grouped.push(all.slice(i, i + 3).join("-"));
  }
  return { code: grouped.join(" "), words: all, checksum };
}
export function parseRecoveryCode(code) {
  const words = String(code).trim().toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (words.length < 3) {
    throw new Error("recovery code too short");
  }
  const checksum = words[words.length - 1];
  const body = words.slice(0, -1);
  const expected = recoveryChecksum(body);
  if (checksum !== expected) {
    throw new Error("recovery code checksum mismatch");
  }
  for (const word of words) {
    if (!PASSPHRASE_WORDS.includes(word)) {
      throw new Error("unknown recovery word: " + word);
    }
  }
  return words;
}
export function createRecoveryKit(vault, options) {
  const opts = options || {};
  vault.requireUnlocked();
  const recovery = generateRecoveryCode({ rng: opts.rng || vault.rng, words: opts.words });
  const salt = randomBytes(16, opts.rng || vault.rng);
  const kdfParams = opts.kdfParams || vault.kdfParams;
  const recoveryKey = deriveMasterKey(recovery.code, salt, kdfParams);
  const wrapped = sealWithKey(recoveryKey, randomBytes(24, opts.rng || vault.rng), vault.vaultKey, utf8Encode("recovery-wrap"));
  wipeBytes(recoveryKey);
  vault.recoveryWrappedKey = wrapped;
  vault.recoverySalt = salt;
  vault.recoveryKdf = kdfParams;
  vault.audit.append("recovery_kit_created", {});
  return {
    code: recovery.code,
    kit: {
      format: "templeos-paw-recovery-kit",
      version: 1,
      vaultName: vault.name,
      createdAt: vault.now(),
      kdf: kdfParams,
      salt: bytesToBase64(salt),
      wrappedKey: bytesToBase64(wrapped),
      fingerprint: bytesToHex(sha256(vault.vaultKey)).slice(0, 16),
      instructions: "store this kit offline; anyone with the code and kit can recover the vault key",
    },
  };
}
export function recoverVaultKey(kit, recoveryCode) {
  parseRecoveryCode(recoveryCode);
  const parsed = typeof kit === "string" ? JSON.parse(kit) : kit;
  if (!parsed || parsed.format !== "templeos-paw-recovery-kit") {
    throw new Error("not a recovery kit");
  }
  const key = deriveMasterKey(recoveryCode.trim().toLowerCase(), base64ToBytes(parsed.salt), parsed.kdf);
  let vaultKey = null;
  try {
    vaultKey = openWithKey(key, base64ToBytes(parsed.wrappedKey), utf8Encode("recovery-wrap"));
  } catch (error) {
    wipeBytes(key);
    throw new Error("invalid recovery code");
  }
  wipeBytes(key);
  const fingerprint = bytesToHex(sha256(vaultKey)).slice(0, 16);
  if (parsed.fingerprint && fingerprint !== parsed.fingerprint) {
    wipeBytes(vaultKey);
    throw new Error("recovered key fingerprint mismatch");
  }
  return vaultKey;
}
export function recoverAndRewrap(vault, kit, recoveryCode, newMasterPassword) {
  const vaultKey = recoverVaultKey(kit, recoveryCode);
  if (!vault.encryptedData) {
    wipeBytes(vaultKey);
    throw new Error("vault has no encrypted data");
  }
  const plain = openWithKey(vaultKey, vault.encryptedData, utf8Encode("vault-data"));
  const parsed = JSON.parse(utf8Decode(plain));
  vault.vaultKey = vaultKey;
  vault.data = parsed.data;
  vault.locked = false;
  vault.lastActivityAt = vault.now();
  vault.salt = randomBytes(16, vault.rng);
  const kek = deriveMasterKey(newMasterPassword, vault.salt, vault.kdfParams);
  vault.wrappedKey = sealWithKey(kek, randomBytes(24, vault.rng), vaultKey, utf8Encode("vault-key-wrap"));
  wipeBytes(kek);
  vault.audit.append("recovery_used", {});
  return vault;
}
