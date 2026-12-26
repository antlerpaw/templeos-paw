import { md5Hex, timingSafeEqualHex } from "./md5.mjs";
import { parseAuthHeader, serializeAuthHeader, makeNonce } from "./headers.mjs";
import { SipError } from "./errors.mjs";
export function ha1(username, realm, password) {
  return md5Hex(`${username}:${realm}:${password}`);
}
export function ha1Sess(username, realm, password, nonce, cnonce) {
  return md5Hex(`${ha1(username, realm, password)}:${nonce}:${cnonce}`);
}
export function ha2(method, uri, qop = null, body = "") {
  if (qop === "auth-int") {
    return md5Hex(`${method}:${uri}:${md5Hex(body)}`);
  }
  return md5Hex(`${method}:${uri}`);
}
export function digestResponse({
  username, realm, password, method, uri, nonce,
  nc = null, cnonce = null, qop = null, body = "", algorithm = "MD5",
}) {
  let a1;
  if (algorithm === "MD5-sess") {
    if (!cnonce) throw new SipError("MD5-sess requires cnonce");
    a1 = ha1Sess(username, realm, password, nonce, cnonce);
  } else if (algorithm === "MD5" || !algorithm) {
    a1 = ha1(username, realm, password);
  } else {
    throw new SipError(`unsupported digest algorithm: ${algorithm}`);
  }
  const a2 = ha2(method, uri, qop, body);
  if (qop) {
    if (!nc || !cnonce) throw new SipError("qop requires nc and cnonce");
    return md5Hex(`${a1}:${nonce}:${nc}:${cnonce}:${qop}:${a2}`);
  }
  return md5Hex(`${a1}:${nonce}:${a2}`);
}
export function formatNc(n) {
  return Number(n).toString(16).padStart(8, "0");
}
export class DigestChallenge {
  constructor({ realm, nonce, opaque = null, algorithm = "MD5", qop = null, stale = false }) {
    if (!realm) throw new SipError("challenge requires realm");
    if (!nonce) throw new SipError("challenge requires nonce");
    this.realm = realm;
    this.nonce = nonce;
    this.opaque = opaque;
    this.algorithm = algorithm;
    this.qop = qop;
    this.stale = stale;
  }
  toHeaderValue() {
    const params = new Map();
    params.set("realm", this.realm);
    params.set("nonce", this.nonce);
    if (this.opaque) params.set("opaque", this.opaque);
    if (this.algorithm) params.set("algorithm", this.algorithm);
    if (this.qop) params.set("qop", this.qop);
    if (this.stale) params.set("stale", "true");
    return serializeAuthHeader("Digest", params);
  }
  static parse(headerValue) {
    const { scheme, params } = parseAuthHeader(headerValue);
    if (scheme.toLowerCase() !== "digest") {
      throw new SipError(`expected Digest challenge, got ${scheme}`);
    }
    return new DigestChallenge({
      realm: params.get("realm"),
      nonce: params.get("nonce"),
      opaque: params.get("opaque") || null,
      algorithm: params.get("algorithm") || "MD5",
      qop: params.get("qop") || null,
      stale: (params.get("stale") || "").toLowerCase() === "true",
    });
  }
}
export class DigestCredentials {
  constructor({ username, realm, nonce, uri, response, algorithm = "MD5", cnonce = null, opaque = null, qop = null, nc = null }) {
    this.username = username;
    this.realm = realm;
    this.nonce = nonce;
    this.uri = uri;
    this.response = response;
    this.algorithm = algorithm;
    this.cnonce = cnonce;
    this.opaque = opaque;
    this.qop = qop;
    this.nc = nc;
  }
  toHeaderValue() {
    const params = new Map();
    params.set("username", this.username);
    params.set("realm", this.realm);
    params.set("nonce", this.nonce);
    params.set("uri", this.uri);
    params.set("response", this.response);
    if (this.algorithm) params.set("algorithm", this.algorithm);
    if (this.cnonce) params.set("cnonce", this.cnonce);
    if (this.opaque) params.set("opaque", this.opaque);
    if (this.qop) params.set("qop", this.qop);
    if (this.nc) params.set("nc", this.nc);
    return serializeAuthHeader("Digest", params);
  }
  static parse(headerValue) {
    const { scheme, params } = parseAuthHeader(headerValue);
    if (scheme.toLowerCase() !== "digest") {
      throw new SipError(`expected Digest credentials, got ${scheme}`);
    }
    return new DigestCredentials({
      username: params.get("username"),
      realm: params.get("realm"),
      nonce: params.get("nonce"),
      uri: params.get("uri"),
      response: params.get("response"),
      algorithm: params.get("algorithm") || "MD5",
      cnonce: params.get("cnonce") || null,
      opaque: params.get("opaque") || null,
      qop: params.get("qop") || null,
      nc: params.get("nc") || null,
    });
  }
}
export function answerChallenge(challenge, { username, password, method, uri, body = "", cnonce = null, ncValue = 1 }) {
  const parsed = typeof challenge === "string" ? DigestChallenge.parse(challenge) : challenge;
  let qop = null;
  if (parsed.qop) {
    const options = parsed.qop.split(",").map((s) => s.trim());
    if (options.includes("auth")) qop = "auth";
    else if (options.includes("auth-int")) qop = "auth-int";
    else qop = options[0];
  }
  const useCnonce = qop || parsed.algorithm === "MD5-sess"
    ? cnonce || makeNonce(username + parsed.nonce)
    : cnonce;
  const nc = qop ? formatNc(ncValue) : null;
  const response = digestResponse({
    username, realm: parsed.realm, password, method, uri,
    nonce: parsed.nonce, nc, cnonce: useCnonce, qop, body,
    algorithm: parsed.algorithm,
  });
  return new DigestCredentials({
    username, realm: parsed.realm, nonce: parsed.nonce, uri, response,
    algorithm: parsed.algorithm, cnonce: useCnonce, opaque: parsed.opaque, qop, nc,
  });
}
export class DigestAuthenticator {
  constructor({ realm = "sip.example.com", users = {}, nonceLifetimeMs = 300000, now = () => 0, secret = "net6-secret" }) {
    this.realm = realm;
    this.users = new Map(Object.entries(users));
    this.nonceLifetimeMs = nonceLifetimeMs;
    this.now = now;
    this.secret = secret;
    this.issuedNonces = new Map();
    this.counter = 0;
    this.usedNc = new Map();
  }
  addUser(username, password) {
    this.users.set(username, password);
    return this;
  }
  removeUser(username) {
    return this.users.delete(username);
  }
  issueNonce() {
    this.counter++;
    const issuedAt = this.now();
    const nonce = md5Hex(`${this.secret}:${issuedAt}:${this.counter}:${this.realm}`);
    this.issuedNonces.set(nonce, issuedAt);
    return nonce;
  }
  challenge({ stale = false, qop = "auth" } = {}) {
    return new DigestChallenge({
      realm: this.realm,
      nonce: this.issueNonce(),
      opaque: md5Hex(this.realm + this.secret).slice(0, 16),
      algorithm: "MD5",
      qop,
      stale,
    });
  }
  isNonceFresh(nonce) {
    const issuedAt = this.issuedNonces.get(nonce);
    if (issuedAt === undefined) return false;
    return this.now() - issuedAt <= this.nonceLifetimeMs;
  }
  pruneNonces() {
    let removed = 0;
    for (const [nonce, issuedAt] of this.issuedNonces) {
      if (this.now() - issuedAt > this.nonceLifetimeMs) {
        this.issuedNonces.delete(nonce);
        removed++;
      }
    }
    return removed;
  }
  verify(credentials, { method, body = "" }) {
    const creds = typeof credentials === "string"
      ? DigestCredentials.parse(credentials)
      : credentials;
    if (!creds.username || !this.users.has(creds.username)) {
      return { ok: false, reason: "unknown-user", stale: false };
    }
    if (creds.realm !== this.realm) {
      return { ok: false, reason: "realm-mismatch", stale: false };
    }
    if (!this.issuedNonces.has(creds.nonce)) {
      return { ok: false, reason: "unknown-nonce", stale: true };
    }
    if (!this.isNonceFresh(creds.nonce)) {
      return { ok: false, reason: "stale-nonce", stale: true };
    }
    if (creds.qop && creds.nc) {
      const key = `${creds.nonce}:${creds.username}`;
      const ncNum = parseInt(creds.nc, 16);
      const last = this.usedNc.get(key) || 0;
      if (ncNum <= last) return { ok: false, reason: "nc-replay", stale: false };
      this.usedNc.set(key, ncNum);
    }
    const password = this.users.get(creds.username);
    const expected = digestResponse({
      username: creds.username, realm: creds.realm, password,
      method, uri: creds.uri, nonce: creds.nonce,
      nc: creds.nc, cnonce: creds.cnonce, qop: creds.qop, body,
      algorithm: creds.algorithm,
    });
    if (!timingSafeEqualHex(expected, creds.response || "")) {
      return { ok: false, reason: "bad-response", stale: false };
    }
    return { ok: true, reason: "ok", stale: false, username: creds.username };
  }
}
