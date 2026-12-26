import { SipError } from "./errors.mjs";
import { parseNameAddr, parseContactList } from "./headers.mjs";
import { normalizeAor, parseSipUri } from "./uri.mjs";
import { DigestAuthenticator } from "./digest.mjs";
export class Binding {
  constructor({ aor, contact, expiresAt, q = 1.0, callId = null, cseq = null, userAgent = null, path = [] }) {
    this.aor = aor;
    this.contact = typeof contact === "string" ? parseNameAddr(contact) : contact;
    this.expiresAt = expiresAt;
    this.q = q;
    this.callId = callId;
    this.cseq = cseq;
    this.userAgent = userAgent;
    this.path = path;
    this.registeredAt = null;
  }
  get contactUri() {
    return this.contact.uri;
  }
  isExpired(now) {
    return this.expiresAt <= now;
  }
  remaining(now) {
    return Math.max(0, Math.floor((this.expiresAt - now) / 1000));
  }
  toContactHeader(now) {
    const addr = this.contact.clone();
    addr.params.set("expires", String(this.remaining(now)));
    if (this.q !== 1.0) addr.params.set("q", String(this.q));
    return addr.toString();
  }
}
export class LocationService {
  constructor({ clock }) {
    if (!clock) throw new SipError("LocationService requires clock");
    this.clock = clock;
    this.bindings = new Map();
  }
  now() {
    return this.clock.now();
  }
  addBinding(aor, binding) {
    const key = normalizeAor(aor);
    if (!this.bindings.has(key)) this.bindings.set(key, []);
    const list = this.bindings.get(key);
    const existingIdx = list.findIndex(
      (b) => b.contact.uri.toString() === binding.contact.uri.toString(),
    );
    binding.registeredAt = this.now();
    if (existingIdx >= 0) list[existingIdx] = binding;
    else list.push(binding);
    list.sort((a, b) => b.q - a.q);
    return binding;
  }
  removeBinding(aor, contactUri) {
    const key = normalizeAor(aor);
    const list = this.bindings.get(key);
    if (!list) return false;
    const target = typeof contactUri === "string" ? contactUri : contactUri.toString();
    const before = list.length;
    const filtered = list.filter((b) => b.contact.uri.toString() !== target);
    if (filtered.length === 0) this.bindings.delete(key);
    else this.bindings.set(key, filtered);
    return filtered.length !== before;
  }
  removeAll(aor) {
    return this.bindings.delete(normalizeAor(aor));
  }
  lookup(aor) {
    const key = normalizeAor(aor);
    const list = this.bindings.get(key) || [];
    const now = this.now();
    const live = list.filter((b) => !b.isExpired(now));
    if (live.length !== list.length) {
      if (live.length === 0) this.bindings.delete(key);
      else this.bindings.set(key, live);
    }
    return [...live].sort((a, b) => b.q - a.q);
  }
  has(aor) {
    return this.lookup(aor).length > 0;
  }
  pruneExpired() {
    let removed = 0;
    for (const [aor, list] of [...this.bindings.entries()]) {
      const live = list.filter((b) => !b.isExpired(this.now()));
      removed += list.length - live.length;
      if (live.length === 0) this.bindings.delete(aor);
      else this.bindings.set(aor, live);
    }
    return removed;
  }
  get aorCount() {
    return this.bindings.size;
  }
  get bindingCount() {
    let total = 0;
    for (const list of this.bindings.values()) total += list.length;
    return total;
  }
  allAors() {
    return [...this.bindings.keys()];
  }
  snapshot() {
    const out = {};
    for (const aor of this.allAors()) {
      out[aor] = this.lookup(aor).map((b) => ({
        contact: b.contact.uri.toString(),
        expiresIn: b.remaining(this.now()),
        q: b.q,
      }));
    }
    return out;
  }
}
export class Registrar {
  constructor({
    clock, domain = "example.com", defaultExpires = 3600, minExpires = 60,
    maxExpires = 86400, authenticator = null, requireAuth = false,
  }) {
    this.clock = clock;
    this.domain = domain;
    this.defaultExpires = defaultExpires;
    this.minExpires = minExpires;
    this.maxExpires = maxExpires;
    this.location = new LocationService({ clock });
    this.authenticator = authenticator;
    this.requireAuth = requireAuth;
    this.lastCSeq = new Map();
  }
  setAuthenticator(auth) {
    this.authenticator = auth;
    return this;
  }
  handleRegister(request) {
    if (request.method !== "REGISTER") {
      throw new SipError("Registrar only handles REGISTER");
    }
    const to = request.to;
    if (!to) return this.errorResponse(request, 400, "Missing To");
    const aor = normalizeAor(to.uri);
    if (this.requireAuth && this.authenticator) {
      const authHeader = request.headers.get("Authorization");
      if (!authHeader) {
        const challenge = this.authenticator.challenge();
        const response = request.createResponse(401);
        response.headers.set("WWW-Authenticate", challenge.toHeaderValue());
        return response;
      }
      const result = this.authenticator.verify(authHeader, { method: "REGISTER" });
      if (!result.ok) {
        const challenge = this.authenticator.challenge({ stale: result.stale });
        const response = request.createResponse(401);
        response.headers.set("WWW-Authenticate", challenge.toHeaderValue());
        return response;
      }
      const expectedUser = to.uri.user;
      if (expectedUser && result.username !== expectedUser) {
        return this.errorResponse(request, 403, "Forbidden");
      }
    }
    const callId = request.callId;
    const cseq = request.cseq ? request.cseq.seq : 0;
    const cseqKey = `${aor}|${callId}`;
    const last = this.lastCSeq.get(cseqKey);
    if (last !== undefined && cseq < last) {
      return this.errorResponse(request, 400, "Stale CSeq");
    }
    this.lastCSeq.set(cseqKey, cseq);
    const contactHeader = request.headers.get("Contact");
    const expiresHeader = request.expires;
    const now = this.clock.now();
    if (!contactHeader) {
      return this.okResponse(request, aor);
    }
    if (contactHeader.trim() === "*") {
      if (expiresHeader !== 0) {
        return this.errorResponse(request, 400, "Star contact requires Expires 0");
      }
      this.location.removeAll(aor);
      return this.okResponse(request, aor);
    }
    let contacts;
    try {
      contacts = parseContactList(contactHeader);
    } catch (e) {
      return this.errorResponse(request, 400, e.message);
    }
    for (const contact of contacts) {
      let expires = contact.expires;
      if (expires === null || expires === undefined) expires = expiresHeader;
      if (expires === null || expires === undefined) expires = this.defaultExpires;
      if (expires > 0 && expires < this.minExpires) {
        const response = request.createResponse(423);
        response.headers.set("Min-Expires", String(this.minExpires));
        return response;
      }
      if (expires > this.maxExpires) expires = this.maxExpires;
      const nameAddr = parseNameAddr(contact.toString());
      nameAddr.params.delete("expires");
      nameAddr.params.delete("q");
      if (expires === 0) {
        this.location.removeBinding(aor, nameAddr.uri);
      } else {
        const binding = new Binding({
          aor,
          contact: nameAddr,
          expiresAt: now + expires * 1000,
          q: contact.q,
          callId,
          cseq,
          userAgent: request.headers.get("User-Agent"),
          path: request.headers.getAll("Path"),
        });
        this.location.addBinding(aor, binding);
      }
    }
    return this.okResponse(request, aor);
  }
  okResponse(request, aor) {
    const response = request.createResponse(200);
    const bindings = this.location.lookup(aor);
    for (const binding of bindings) {
      response.headers.add("Contact", binding.toContactHeader(this.clock.now()));
    }
    const date = new Date(Date.UTC(2026, 0, 1) + this.clock.now());
    response.headers.set("Date", date.toUTCString());
    return response;
  }
  errorResponse(request, status, reason) {
    return request.createResponse(status, reason);
  }
  lookup(uri) {
    return this.location.lookup(typeof uri === "string" ? uri : uri.toString());
  }
  resolveTargets(uri) {
    const bindings = this.lookup(uri);
    return bindings.map((b) => b.contact.uri.clone());
  }
}
export function makeRegistrarWithAuth({ clock, domain = "example.com", users = {}, realm = null }) {
  const authenticator = new DigestAuthenticator({
    realm: realm || domain,
    users,
    now: () => clock.now(),
  });
  const registrar = new Registrar({
    clock, domain, authenticator, requireAuth: true,
  });
  return { registrar, authenticator };
}
export function aorFromUri(uri) {
  const parsed = typeof uri === "string" ? parseSipUri(uri) : uri;
  return parsed.aor;
}
