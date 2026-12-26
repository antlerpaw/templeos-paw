import {
  hmacSha256Bytes, timingSafeEqual, randomBytes, bytesToBase32, base32ToBytes,
  sha256Hex, utf8Encode, pbkdf2Sha256, bytesToHex,
} from "../stdlib/crypto.mjs";
import { serr, assertInteger, normalizeClock } from "./errors.mjs";
export const DEFAULT_TOTP_PERIOD_S = 30;
export const DEFAULT_TOTP_DIGITS = 6;
export function generateTotpSecret({ byteLength = 20, random = randomBytes } = {}) {
  assertInteger(byteLength, "secret byteLength", { min: 10, max: 64 });
  const bytes = random(byteLength);
  return { bytes: Uint8Array.from(bytes), base32: bytesToBase32(bytes, { padding: false }) };
}
export function decodeTotpSecret(secret) {
  if (secret instanceof Uint8Array) return Uint8Array.from(secret);
  if (Array.isArray(secret)) return Uint8Array.from(secret);
  if (typeof secret === "string") {
    const cleaned = secret.replace(/[\s-]/g, "").toUpperCase();
    if (!/^[A-Z2-7]+={0,6}$/.test(cleaned)) throw serr("EINVAL", "TOTP secret is not valid base32");
    return base32ToBytes(cleaned);
  }
  throw serr("EINVAL", "TOTP secret must be bytes or a base32 string");
}
export function counterBytes(counter) {
  if (!Number.isSafeInteger(counter) || counter < 0) throw serr("EINVAL", "HOTP counter must be a non-negative integer");
  const bytes = new Uint8Array(8);
  let remaining = BigInt(counter);
  for (let i = 7; i >= 0; i--) {
    bytes[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return bytes;
}
export function hotp(secret, counter, digits = DEFAULT_TOTP_DIGITS) {
  assertInteger(digits, "totp digits", { min: 4, max: 10 });
  const key = decodeTotpSecret(secret);
  const digest = hmacSha256Bytes(key, counterBytes(counter));
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24)
    | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8)
    | (digest[offset + 3] & 0xff);
  const modulus = 10 ** digits;
  return String(binary % modulus).padStart(digits, "0");
}
export function totpCounter(atMs, periodS = DEFAULT_TOTP_PERIOD_S) {
  assertInteger(periodS, "totp period", { min: 5, max: 3600 });
  return Math.floor(atMs / (periodS * 1000));
}
export function totp(secret, atMs = Date.now(), { periodS = DEFAULT_TOTP_PERIOD_S, digits = DEFAULT_TOTP_DIGITS } = {}) {
  return hotp(secret, totpCounter(atMs, periodS), digits);
}
export function secondsRemaining(atMs = Date.now(), periodS = DEFAULT_TOTP_PERIOD_S) {
  const periodMs = periodS * 1000;
  return Math.ceil((periodMs - (atMs % periodMs)) / 1000);
}
export function verifyTotp(secret, code, options = {}) {
  const atMs = options.atMs ?? Date.now();
  const periodS = options.periodS ?? DEFAULT_TOTP_PERIOD_S;
  const digits = options.digits ?? DEFAULT_TOTP_DIGITS;
  const window = options.window ?? 1;
  assertInteger(window, "totp window", { min: 0, max: 5 });
  const cleaned = String(code ?? "").replace(/[\s-]/g, "");
  if (!new RegExp(`^\\d{${digits}}$`).test(cleaned)) {
    return { ok: false, reason: "malformed-code" };
  }
  const center = totpCounter(atMs, periodS);
  for (let delta = -window; delta <= window; delta++) {
    const counter = center + delta;
    if (counter < 0) continue;
    const expected = hotp(secret, counter, digits);
    if (timingSafeEqual(utf8Encode(cleaned), utf8Encode(expected))) {
      return { ok: true, counter, delta, periodS, digits };
    }
  }
  return { ok: false, reason: "code-mismatch" };
}
export function buildOtpAuthUri({ issuer = "TempleOS-paw", account, secretBase32, digits = 6, periodS = 30 } = {}) {
  if (!account) throw serr("EINVAL", "otpauth account is required");
  if (!secretBase32) throw serr("EINVAL", "otpauth secret is required");
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: "SHA256",
    digits: String(digits),
    period: String(periodS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
export function parseOtpAuthUri(uri) {
  let url;
  try {
    url = new URL(String(uri));
  } catch {
    throw serr("EINVAL", "otpauth URI is not a valid URL");
  }
  if (url.protocol !== "otpauth:" || url.hostname !== "totp") {
    throw serr("EINVAL", "only otpauth://totp URIs are supported");
  }
  const label = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const [labelIssuer, account] = label.includes(":") ? label.split(/:(.*)/s).slice(0, 2) : [null, label];
  const secret = url.searchParams.get("secret");
  if (!secret) throw serr("EINVAL", "otpauth URI has no secret");
  decodeTotpSecret(secret);
  return {
    issuer: url.searchParams.get("issuer") ?? labelIssuer,
    account,
    secretBase32: secret,
    algorithm: url.searchParams.get("algorithm") ?? "SHA1",
    digits: Number(url.searchParams.get("digits") ?? 6),
    periodS: Number(url.searchParams.get("period") ?? 30),
  };
}
function hashBackupCode(code, salt) {
  return bytesToHex(pbkdf2Sha256(code.replace(/[\s-]/g, "").toUpperCase(), salt, 2000, 32));
}
export class TotpManager {
  constructor(options = {}) {
    this.now = normalizeClock(options.now);
    this.audit = options.audit ?? null;
    this.random = options.randomBytes ?? randomBytes;
    this.periodS = options.periodS ?? DEFAULT_TOTP_PERIOD_S;
    this.digits = options.digits ?? DEFAULT_TOTP_DIGITS;
    this.window = options.window ?? 1;
    this.issuer = options.issuer ?? "TempleOS-paw";
    this.enrollments = new Map();
    this.pending = new Map();
  }
  _audit(event, options = {}) {
    if (this.audit) this.audit.record("totp", event, options);
  }
  beginEnrollment(username) {
    const secret = generateTotpSecret({ random: this.random });
    const pending = {
      username,
      secretBytes: secret.bytes,
      secretBase32: secret.base32,
      createdAt: this.now(),
    };
    this.pending.set(username, pending);
    this._audit("totp.enrollBegin", { actor: username, outcome: "success" });
    return {
      secretBase32: secret.base32,
      uri: buildOtpAuthUri({
        issuer: this.issuer,
        account: username,
        secretBase32: secret.base32,
        digits: this.digits,
        periodS: this.periodS,
      }),
      digits: this.digits,
      periodS: this.periodS,
      algorithm: "SHA256",
    };
  }
  confirmEnrollment(username, code) {
    const pending = this.pending.get(username);
    if (!pending) throw serr("ENOENT", `no pending TOTP enrollment for ${username}`);
    const verdict = verifyTotp(pending.secretBytes, code, {
      atMs: this.now(),
      periodS: this.periodS,
      digits: this.digits,
      window: this.window,
    });
    if (!verdict.ok) {
      this._audit("totp.enrollConfirm", { actor: username, outcome: "failure", severity: "notice" });
      return { ok: false, reason: verdict.reason };
    }
    const enrollment = {
      username,
      secretBytes: pending.secretBytes,
      secretBase32: pending.secretBase32,
      enrolledAt: this.now(),
      lastUsedCounter: verdict.counter,
      backupCodes: [],
      failures: 0,
    };
    this.enrollments.set(username, enrollment);
    this.pending.delete(username);
    const backupCodes = this._issueBackupCodes(enrollment, 8);
    this._audit("totp.enrollConfirm", { actor: username, outcome: "success", severity: "notice" });
    return { ok: true, backupCodes, enrolledAt: enrollment.enrolledAt };
  }
  _issueBackupCodes(enrollment, count) {
    const plain = [];
    enrollment.backupCodes = [];
    for (let i = 0; i < count; i++) {
      const raw = bytesToHex(this.random(5)).toUpperCase();
      const code = `${raw.slice(0, 5)}-${raw.slice(5)}`;
      const salt = bytesToHex(this.random(8));
      enrollment.backupCodes.push({ salt, hash: hashBackupCode(code, salt), usedAt: null });
      plain.push(code);
    }
    return plain;
  }
  regenerateBackupCodes(username) {
    const enrollment = this._require(username);
    const codes = this._issueBackupCodes(enrollment, 8);
    this._audit("totp.backupCodesRegenerated", { actor: username, outcome: "success", severity: "notice" });
    return codes;
  }
  backupCodesRemaining(username) {
    const enrollment = this.enrollments.get(username);
    if (!enrollment) return 0;
    return enrollment.backupCodes.filter((entry) => entry.usedAt === null).length;
  }
  _require(username) {
    const enrollment = this.enrollments.get(username);
    if (!enrollment) throw serr("ENOENT", `TOTP is not enabled for ${username}`);
    return enrollment;
  }
  isEnabled(username) {
    return this.enrollments.has(username);
  }
  currentCode(username) {
    const enrollment = this._require(username);
    return totp(enrollment.secretBytes, this.now(), { periodS: this.periodS, digits: this.digits });
  }
  verify(username, code) {
    const enrollment = this.enrollments.get(username);
    if (!enrollment) return { ok: false, reason: "totp-not-enabled" };
    const verdict = verifyTotp(enrollment.secretBytes, code, {
      atMs: this.now(),
      periodS: this.periodS,
      digits: this.digits,
      window: this.window,
    });
    if (!verdict.ok) {
      enrollment.failures++;
      this._audit("totp.verify", { actor: username, outcome: "failure", severity: "notice" });
      return { ok: false, reason: verdict.reason };
    }
    if (verdict.counter <= enrollment.lastUsedCounter) {
      enrollment.failures++;
      this._audit("totp.replay", { actor: username, outcome: "failure", severity: "warning" });
      return { ok: false, reason: "code-replayed" };
    }
    enrollment.lastUsedCounter = verdict.counter;
    enrollment.failures = 0;
    this._audit("totp.verify", { actor: username, outcome: "success" });
    return { ok: true, counter: verdict.counter, delta: verdict.delta };
  }
  verifyBackupCode(username, code) {
    const enrollment = this.enrollments.get(username);
    if (!enrollment) return { ok: false, reason: "totp-not-enabled" };
    for (const entry of enrollment.backupCodes) {
      if (entry.usedAt !== null) continue;
      const candidate = hashBackupCode(String(code ?? ""), entry.salt);
      if (timingSafeEqual(utf8Encode(candidate), utf8Encode(entry.hash))) {
        entry.usedAt = this.now();
        this._audit("totp.backupCodeUsed", { actor: username, outcome: "success", severity: "notice" });
        return { ok: true, remaining: this.backupCodesRemaining(username) };
      }
    }
    enrollment.failures++;
    this._audit("totp.backupCodeUsed", { actor: username, outcome: "failure", severity: "warning" });
    return { ok: false, reason: "backup-code-mismatch" };
  }
  disable(username, code, options = {}) {
    const enrollment = this._require(username);
    if (!options.force) {
      const verdict = this.verify(username, code);
      if (!verdict.ok) return { ok: false, reason: verdict.reason };
    }
    this.enrollments.delete(username);
    this.pending.delete(username);
    void enrollment;
    this._audit("totp.disable", { actor: options.actor ?? username, target: username, outcome: "success", severity: "notice" });
    return { ok: true };
  }
  status(username) {
    const enrollment = this.enrollments.get(username);
    if (!enrollment) return { enabled: false, pending: this.pending.has(username) };
    return {
      enabled: true,
      pending: this.pending.has(username),
      enrolledAt: enrollment.enrolledAt,
      backupCodesRemaining: this.backupCodesRemaining(username),
      failures: enrollment.failures,
      periodS: this.periodS,
      digits: this.digits,
      secretFingerprint: sha256Hex(enrollment.secretBytes).slice(0, 12),
    };
  }
  serialize() {
    return {
      format: "templeos-paw-totp/1",
      periodS: this.periodS,
      digits: this.digits,
      window: this.window,
      issuer: this.issuer,
      enrollments: [...this.enrollments.values()].map((enrollment) => ({
        username: enrollment.username,
        secretBase32: enrollment.secretBase32,
        enrolledAt: enrollment.enrolledAt,
        lastUsedCounter: enrollment.lastUsedCounter,
        backupCodes: enrollment.backupCodes.map((entry) => ({ ...entry })),
        failures: enrollment.failures,
      })),
    };
  }
  static deserialize(data, options = {}) {
    if (!data || data.format !== "templeos-paw-totp/1") throw serr("EINVAL", "corrupt TOTP snapshot");
    const manager = new TotpManager({
      ...options,
      periodS: data.periodS,
      digits: data.digits,
      window: data.window,
      issuer: data.issuer,
    });
    for (const entry of data.enrollments) {
      manager.enrollments.set(entry.username, {
        username: entry.username,
        secretBytes: decodeTotpSecret(entry.secretBase32),
        secretBase32: entry.secretBase32,
        enrolledAt: entry.enrolledAt,
        lastUsedCounter: entry.lastUsedCounter,
        backupCodes: entry.backupCodes.map((code) => ({ ...code })),
        failures: entry.failures ?? 0,
      });
    }
    return manager;
  }
}
