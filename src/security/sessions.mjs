import {
  hmacSha256Bytes, timingSafeEqual, randomBytes, bytesToBase64, base64ToBytes,
  bytesToHex, utf8Encode, utf8Decode, sha256Hex,
} from "../stdlib/crypto.mjs";
import { serr, assertNonEmptyString, assertInteger, normalizeClock, uniqueStrings } from "./errors.mjs";
export const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60_000;
export const DEFAULT_REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;
export const DEFAULT_IDLE_TTL_MS = 60 * 60_000;
export function base64UrlEncode(bytes) {
  return bytesToBase64(bytes, { urlSafe: true, padding: false });
}
export function base64UrlDecode(text) {
  const normalized = String(text).replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  return base64ToBytes(padded);
}
export function encodeTokenPayload(payload) {
  return base64UrlEncode(utf8Encode(JSON.stringify(payload)));
}
export function decodeTokenPayload(part) {
  try {
    return JSON.parse(utf8Decode(base64UrlDecode(part)));
  } catch {
    throw serr("EAUTH", "malformed session token payload");
  }
}
export class SessionManager {
  constructor(options = {}) {
    this.now = normalizeClock(options.now);
    this.audit = options.audit ?? null;
    this.random = options.randomBytes ?? randomBytes;
    this.secret = options.secret === undefined ? this.random(32) : options.secret;
    const secretBytes = typeof this.secret === "string" ? utf8Encode(this.secret) : this.secret;
    if (!secretBytes || secretBytes.length < 16) throw serr("EINVAL", "session secret must be at least 16 bytes");
    this.secretBytes = Uint8Array.from(secretBytes);
    this.ttlMs = options.ttlMs ?? DEFAULT_SESSION_TTL_MS;
    this.refreshTtlMs = options.refreshTtlMs ?? DEFAULT_REFRESH_TTL_MS;
    this.idleTtlMs = options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS;
    this.maxSessionsPerUser = options.maxSessionsPerUser ?? 10;
    assertInteger(this.ttlMs, "session ttlMs", { min: 1 });
    assertInteger(this.refreshTtlMs, "refresh ttlMs", { min: 1 });
    assertInteger(this.maxSessionsPerUser, "maxSessionsPerUser", { min: 1 });
    this.sessions = new Map();
    this.byUser = new Map();
    this.revoked = new Map();
  }
  _audit(event, options = {}) {
    if (this.audit) this.audit.record("session", event, options);
  }
  _sign(payloadPart) {
    return base64UrlEncode(hmacSha256Bytes(this.secretBytes, utf8Encode(`paw-session.${payloadPart}`)));
  }
  _mint(payload) {
    const part = encodeTokenPayload(payload);
    return `${part}.${this._sign(part)}`;
  }
  _parse(token) {
    assertNonEmptyString(token, "session token", 8192);
    const dot = token.lastIndexOf(".");
    if (dot <= 0 || dot === token.length - 1) throw serr("EAUTH", "malformed session token");
    const part = token.slice(0, dot);
    const signature = token.slice(dot + 1);
    const expected = this._sign(part);
    if (!timingSafeEqual(utf8Encode(signature), utf8Encode(expected))) {
      throw serr("EAUTH", "session token signature mismatch");
    }
    const payload = decodeTokenPayload(part);
    if (!payload || typeof payload !== "object" || !payload.sid || !payload.sub) {
      throw serr("EAUTH", "session token payload is incomplete");
    }
    return payload;
  }
  _index(session) {
    if (!this.byUser.has(session.username)) this.byUser.set(session.username, new Set());
    this.byUser.get(session.username).add(session.sid);
  }
  _unindex(session) {
    const set = this.byUser.get(session.username);
    if (!set) return;
    set.delete(session.sid);
    if (set.size === 0) this.byUser.delete(session.username);
  }
  _remove(session, reason) {
    this.sessions.delete(session.sid);
    this._unindex(session);
    this.revoked.set(session.sid, { at: this.now(), reason, username: session.username });
  }
  _enforceUserLimit(username) {
    const set = this.byUser.get(username);
    if (!set) return 0;
    let evicted = 0;
    const mine = [...set].map((sid) => this.sessions.get(sid)).filter(Boolean);
    mine.sort((a, b) => a.createdAt - b.createdAt);
    while (mine.length >= this.maxSessionsPerUser) {
      const oldest = mine.shift();
      this._remove(oldest, "evicted-limit");
      evicted++;
      this._audit("session.evict", { actor: username, outcome: "success", detail: { sid: oldest.sid } });
    }
    return evicted;
  }
  create(username, options = {}) {
    assertNonEmptyString(username, "username", 64);
    const now = this.now();
    this.cleanup();
    this._enforceUserLimit(username);
    const sid = bytesToHex(this.random(16));
    const ttlMs = options.ttlMs ?? this.ttlMs;
    const refreshTtlMs = options.refreshTtlMs ?? this.refreshTtlMs;
    const session = {
      sid,
      username,
      uid: options.uid ?? null,
      scopes: uniqueStrings(options.scopes ?? ["read", "write"]),
      device: options.device ?? null,
      source: options.source ?? null,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + ttlMs,
      refreshExpiresAt: now + refreshTtlMs,
      idleTtlMs: options.idleTtlMs ?? this.idleTtlMs,
      generation: 1,
      refreshId: bytesToHex(this.random(12)),
    };
    this.sessions.set(sid, session);
    this._index(session);
    const token = this._mint({
      sid,
      sub: username,
      uid: session.uid,
      scopes: session.scopes,
      iat: now,
      exp: session.expiresAt,
      gen: session.generation,
      typ: "access",
    });
    const refreshToken = this._mint({
      sid,
      sub: username,
      rid: session.refreshId,
      iat: now,
      exp: session.refreshExpiresAt,
      gen: session.generation,
      typ: "refresh",
    });
    this._audit("session.create", {
      actor: username,
      outcome: "success",
      detail: { sid, scopes: session.scopes, device: session.device },
    });
    return {
      token,
      refreshToken,
      session: this.sessionView(session),
      expiresAt: session.expiresAt,
      refreshExpiresAt: session.refreshExpiresAt,
    };
  }
  sessionView(session) {
    return {
      sid: session.sid,
      username: session.username,
      uid: session.uid,
      scopes: [...session.scopes],
      device: session.device,
      source: session.source,
      createdAt: session.createdAt,
      lastSeenAt: session.lastSeenAt,
      expiresAt: session.expiresAt,
      refreshExpiresAt: session.refreshExpiresAt,
      generation: session.generation,
      fingerprint: sha256Hex(session.sid).slice(0, 12),
    };
  }
  _liveSession(payload, expectedType) {
    if (payload.typ !== expectedType) throw serr("EAUTH", `expected a ${expectedType} token`);
    const now = this.now();
    if (payload.exp !== undefined && now >= payload.exp) {
      throw serr("EAUTH", "session token has expired", { expiredAt: payload.exp });
    }
    const session = this.sessions.get(payload.sid);
    if (!session) {
      const revoked = this.revoked.get(payload.sid);
      throw serr("EAUTH", revoked ? "session has been revoked" : "unknown session", {
        reason: revoked?.reason ?? "unknown",
      });
    }
    if (session.username !== payload.sub) throw serr("EAUTH", "session subject mismatch");
    if (expectedType === "access" && now >= session.expiresAt) {
      this._remove(session, "expired");
      throw serr("EAUTH", "session has expired", { expiredAt: session.expiresAt });
    }
    if (expectedType === "access" && session.idleTtlMs > 0 && now - session.lastSeenAt > session.idleTtlMs) {
      this._remove(session, "idle-expired");
      this._audit("session.idleExpire", { actor: session.username, outcome: "failure", severity: "notice" });
      throw serr("EAUTH", "session expired from inactivity");
    }
    return session;
  }
  verify(token, options = {}) {
    const payload = this._parse(token);
    const session = this._liveSession(payload, "access");
    if (options.scope !== undefined && !session.scopes.includes(options.scope) && !session.scopes.includes("*")) {
      this._audit("session.scopeDenied", {
        actor: session.username,
        outcome: "failure",
        severity: "warning",
        detail: { scope: options.scope, scopes: session.scopes },
      });
      throw serr("EPERM", `session lacks scope ${options.scope}`, { scope: options.scope });
    }
    if (options.touch !== false) session.lastSeenAt = this.now();
    return { ok: true, session: this.sessionView(session), payload };
  }
  tryVerify(token, options = {}) {
    try {
      return this.verify(token, options);
    } catch (error) {
      return { ok: false, reason: error.message, code: error.code ?? "EAUTH" };
    }
  }
  refresh(refreshToken, options = {}) {
    const payload = this._parse(refreshToken);
    const session = this._liveSession(payload, "refresh");
    const now = this.now();
    if (now >= session.refreshExpiresAt) {
      this._remove(session, "refresh-expired");
      throw serr("EAUTH", "refresh token has expired");
    }
    if (payload.rid !== session.refreshId) {
      this._remove(session, "refresh-reuse");
      this._audit("session.refreshReuse", {
        actor: session.username,
        outcome: "failure",
        severity: "alert",
        detail: { sid: session.sid },
      });
      throw serr("EAUTH", "refresh token reuse detected; session revoked");
    }
    session.generation++;
    session.refreshId = bytesToHex(this.random(12));
    session.lastSeenAt = now;
    session.expiresAt = now + (options.ttlMs ?? this.ttlMs);
    if (options.extendRefresh) session.refreshExpiresAt = now + this.refreshTtlMs;
    if (options.scopes !== undefined) session.scopes = uniqueStrings(options.scopes);
    const token = this._mint({
      sid: session.sid,
      sub: session.username,
      uid: session.uid,
      scopes: session.scopes,
      iat: now,
      exp: session.expiresAt,
      gen: session.generation,
      typ: "access",
    });
    const nextRefresh = this._mint({
      sid: session.sid,
      sub: session.username,
      rid: session.refreshId,
      iat: now,
      exp: session.refreshExpiresAt,
      gen: session.generation,
      typ: "refresh",
    });
    this._audit("session.refresh", {
      actor: session.username,
      outcome: "success",
      detail: { sid: session.sid, generation: session.generation },
    });
    return {
      token,
      refreshToken: nextRefresh,
      session: this.sessionView(session),
      expiresAt: session.expiresAt,
      refreshExpiresAt: session.refreshExpiresAt,
    };
  }
  revoke(tokenOrSid, options = {}) {
    let sid = tokenOrSid;
    if (typeof tokenOrSid === "string" && tokenOrSid.includes(".")) {
      sid = this._parse(tokenOrSid).sid;
    }
    const session = this.sessions.get(sid);
    if (!session) return { revoked: false, sid };
    this._remove(session, options.reason ?? "revoked");
    this._audit("session.revoke", {
      actor: options.actor ?? session.username,
      outcome: "success",
      severity: "notice",
      detail: { sid, reason: options.reason ?? "revoked" },
    });
    return { revoked: true, sid, username: session.username };
  }
  revokeAllForUser(username, options = {}) {
    const set = this.byUser.get(username);
    if (!set) return { revoked: 0, username };
    let revoked = 0;
    for (const sid of [...set]) {
      const session = this.sessions.get(sid);
      if (!session) continue;
      if (options.exceptSid && sid === options.exceptSid) continue;
      this._remove(session, options.reason ?? "revoked-all");
      revoked++;
    }
    this._audit("session.revokeAll", {
      actor: options.actor ?? username,
      target: username,
      outcome: "success",
      severity: "notice",
      detail: { revoked },
    });
    return { revoked, username };
  }
  listForUser(username) {
    const set = this.byUser.get(username);
    if (!set) return [];
    return [...set]
      .map((sid) => this.sessions.get(sid))
      .filter(Boolean)
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
      .map((session) => this.sessionView(session));
  }
  listAll() {
    return [...this.sessions.values()]
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
      .map((session) => this.sessionView(session));
  }
  cleanup() {
    const now = this.now();
    let removed = 0;
    for (const session of [...this.sessions.values()]) {
      const accessDead = now >= session.expiresAt;
      const refreshDead = now >= session.refreshExpiresAt;
      const idleDead = session.idleTtlMs > 0 && now - session.lastSeenAt > session.idleTtlMs;
      if ((accessDead && refreshDead) || idleDead) {
        this._remove(session, idleDead ? "idle-expired" : "expired");
        removed++;
      }
    }
    const revokedCutoff = now - this.refreshTtlMs;
    for (const [sid, info] of this.revoked) {
      if (info.at < revokedCutoff) this.revoked.delete(sid);
    }
    return { removed, active: this.sessions.size };
  }
  hasScope(token, scope) {
    const result = this.tryVerify(token, { touch: false });
    if (!result.ok) return false;
    return result.session.scopes.includes(scope) || result.session.scopes.includes("*");
  }
  requireScope(token, scope) {
    return this.verify(token, { scope });
  }
  serialize() {
    return {
      format: "templeos-paw-sessions/1",
      ttlMs: this.ttlMs,
      refreshTtlMs: this.refreshTtlMs,
      idleTtlMs: this.idleTtlMs,
      maxSessionsPerUser: this.maxSessionsPerUser,
      sessions: [...this.sessions.values()].map((session) => ({ ...session, scopes: [...session.scopes] })),
      revoked: [...this.revoked.entries()].map(([sid, info]) => ({ sid, ...info })),
    };
  }
  static deserialize(data, options = {}) {
    if (!data || data.format !== "templeos-paw-sessions/1") throw serr("EINVAL", "corrupt session snapshot");
    if (options.secret === undefined) throw serr("EINVAL", "restoring sessions requires the signing secret");
    const manager = new SessionManager({
      ...options,
      ttlMs: data.ttlMs,
      refreshTtlMs: data.refreshTtlMs,
      idleTtlMs: data.idleTtlMs,
      maxSessionsPerUser: data.maxSessionsPerUser,
    });
    for (const sessionData of data.sessions) {
      const session = { ...sessionData, scopes: [...sessionData.scopes] };
      manager.sessions.set(session.sid, session);
      manager._index(session);
    }
    for (const info of data.revoked ?? []) {
      manager.revoked.set(info.sid, { at: info.at, reason: info.reason, username: info.username });
    }
    manager.cleanup();
    return manager;
  }
  stats() {
    const users = new Set([...this.sessions.values()].map((session) => session.username));
    return { active: this.sessions.size, users: users.size, revokedRemembered: this.revoked.size };
  }
}
