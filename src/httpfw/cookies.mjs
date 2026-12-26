import { randomId, signValue, unsignValue } from "./crypto.mjs";
import { safeDecode } from "./utils.mjs";
export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  const text = Array.isArray(header) ? header.join("; ") : String(header);
  for (const part of text.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (!name) continue;
    let value = part.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1);
    out[name] = safeDecode(value);
  }
  return out;
}
export function serializeCookie(name, value, options = {}) {
  const encodedName = encodeURIComponent(String(name));
  const encodedValue = encodeURIComponent(String(value ?? ""));
  const parts = [`${encodedName}=${encodedValue}`];
  if (options.maxAge !== undefined && options.maxAge !== null) {
    parts.push(`Max-Age=${Math.floor(Number(options.maxAge))}`);
  }
  if (options.expires) {
    const date = options.expires instanceof Date ? options.expires : new Date(options.expires);
    parts.push(`Expires=${date.toUTCString()}`);
  }
  if (options.domain) parts.push(`Domain=${options.domain}`);
  parts.push(`Path=${options.path || "/"}`);
  if (options.httpOnly !== false) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.sameSite) {
    const sameSite = String(options.sameSite);
    const normalized = sameSite[0].toUpperCase() + sameSite.slice(1).toLowerCase();
    parts.push(`SameSite=${normalized === "None" ? "None" : normalized}`);
    if (normalized === "None" && !options.secure) parts.push("Secure");
  }
  if (options.partitioned) parts.push("Partitioned");
  if (options.priority) parts.push(`Priority=${options.priority}`);
  return parts.join("; ");
}
export function clearCookieHeader(name, options = {}) {
  return serializeCookie(name, "", {
    ...options,
    maxAge: 0,
    expires: new Date(0),
  });
}
export class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  set(name, value, options = {}) {
    this.cookies.set(name, { name, value: String(value), options });
    return this;
  }
  get(name) {
    const entry = this.cookies.get(name);
    return entry ? entry.value : undefined;
  }
  has(name) {
    return this.cookies.has(name);
  }
  delete(name) {
    this.cookies.delete(name);
    return this;
  }
  clear() {
    this.cookies.clear();
    return this;
  }
  absorbSetCookie(headers) {
    const values = Array.isArray(headers) ? headers : headers ? [headers] : [];
    for (const header of values) {
      const first = String(header).split(";")[0];
      const eq = first.indexOf("=");
      if (eq === -1) continue;
      const name = safeDecode(first.slice(0, eq).trim());
      const value = safeDecode(first.slice(eq + 1).trim());
      const lower = String(header).toLowerCase();
      if (value === "" || lower.includes("max-age=0")) this.cookies.delete(name);
      else this.cookies.set(name, { name, value, options: {} });
    }
    return this;
  }
  header() {
    return Array.from(this.cookies.values())
      .map((entry) => `${encodeURIComponent(entry.name)}=${encodeURIComponent(entry.value)}`)
      .join("; ");
  }
  toObject() {
    const out = {};
    for (const entry of this.cookies.values()) out[entry.name] = entry.value;
    return out;
  }
}
export function signedCookieValue(value, secret) {
  return signValue(value, secret);
}
export function readSignedCookie(value, secret) {
  if (!value) return null;
  return unsignValue(value, secret);
}
export class MemorySessionStore {
  constructor(options = {}) {
    this.sessions = new Map();
    this.ttlMs = options.ttlMs || 1000 * 60 * 60 * 24;
    this.now = options.now || (() => Date.now());
  }
  create(data = {}) {
    const id = randomId(24);
    const now = this.now();
    const record = {
      id,
      data: { ...data },
      createdAt: now,
      updatedAt: now,
      expiresAt: now + this.ttlMs,
    };
    this.sessions.set(id, record);
    return record;
  }
  get(id) {
    if (!id) return null;
    const record = this.sessions.get(id);
    if (!record) return null;
    if (record.expiresAt <= this.now()) {
      this.sessions.delete(id);
      return null;
    }
    return record;
  }
  set(id, data) {
    const now = this.now();
    const existing = this.sessions.get(id);
    const record = {
      id,
      data: { ...data },
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      expiresAt: now + this.ttlMs,
    };
    this.sessions.set(id, record);
    return record;
  }
  destroy(id) {
    return this.sessions.delete(id);
  }
  touch(id) {
    const record = this.get(id);
    if (!record) return null;
    record.updatedAt = this.now();
    record.expiresAt = this.now() + this.ttlMs;
    return record;
  }
  regenerate(oldId, data = {}) {
    if (oldId) this.destroy(oldId);
    return this.create(data);
  }
  prune() {
    const now = this.now();
    let removed = 0;
    for (const [id, record] of this.sessions.entries()) {
      if (record.expiresAt <= now) {
        this.sessions.delete(id);
        removed++;
      }
    }
    return removed;
  }
  clear() {
    this.sessions.clear();
  }
  get size() {
    return this.sessions.size;
  }
  all() {
    this.prune();
    return Array.from(this.sessions.values());
  }
}
export class Session {
  constructor(store, record, options = {}) {
    this.store = store;
    this.id = record.id;
    this.data = record.data;
    this.createdAt = record.createdAt;
    this.isNew = Boolean(options.isNew);
    this.destroyed = false;
    this.dirty = false;
  }
  get(key, fallback = undefined) {
    return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : fallback;
  }
  set(key, value) {
    this.data[key] = value;
    this.dirty = true;
    return this;
  }
  has(key) {
    return Object.prototype.hasOwnProperty.call(this.data, key);
  }
  delete(key) {
    delete this.data[key];
    this.dirty = true;
    return this;
  }
  clear() {
    this.data = {};
    this.dirty = true;
    return this;
  }
  save() {
    if (this.destroyed) return null;
    const record = this.store.set(this.id, this.data);
    this.dirty = false;
    return record;
  }
  destroy() {
    this.destroyed = true;
    this.data = {};
    return this.store.destroy(this.id);
  }
  regenerate(keepData = true) {
    const data = keepData ? { ...this.data } : {};
    const record = this.store.regenerate(this.id, data);
    this.id = record.id;
    this.data = record.data;
    this.isNew = true;
    this.destroyed = false;
    this.dirty = true;
    return this;
  }
  flash(key, value) {
    if (value === undefined) {
      const flashes = this.data._flash || {};
      const result = flashes[key];
      delete flashes[key];
      this.data._flash = flashes;
      this.dirty = true;
      return result;
    }
    if (!this.data._flash) this.data._flash = {};
    this.data._flash[key] = value;
    this.dirty = true;
    return this;
  }
  toJSON() {
    return { id: this.id, data: this.data, isNew: this.isNew };
  }
}
export function sessionMiddleware(options = {}) {
  const store = options.store || new MemorySessionStore(options);
  const cookieName = options.name || options.cookieName || "sid";
  const secret = options.secret || null;
  const cookieOptions = options.cookie || {};
  const saveUninitialized = options.saveUninitialized ?? false;
  const middleware = async function session(ctx, next) {
    const raw = ctx.req.cookies[cookieName];
    let id = null;
    if (raw) id = secret ? readSignedCookie(raw, secret) : raw;
    let record = id ? store.get(id) : null;
    let isNew = false;
    if (!record) {
      record = store.create({});
      isNew = true;
    }
    const session = new Session(store, record, { isNew });
    ctx.session = session;
    ctx.req.session = session;
    ctx.req.sessionId = session.id;
    ctx.state.session = session;
    try {
      await next();
    } finally {
      if (session.destroyed) {
        ctx.res.clearCookie(cookieName, cookieOptions);
      } else if (session.dirty || session.isNew && saveUninitialized || session.id !== id) {
        session.save();
        const value = secret ? signedCookieValue(session.id, secret) : session.id;
        ctx.res.cookie(cookieName, value, {
          httpOnly: true,
          sameSite: "Lax",
          path: "/",
          maxAge: Math.floor(store.ttlMs / 1000),
          ...cookieOptions,
        });
      } else if (id) {
        store.touch(id);
      }
    }
  };
  middleware.store = store;
  return middleware;
}
export function cookieParser(options = {}) {
  const secret = options.secret || null;
  return async function cookieParserMiddleware(ctx, next) {
    ctx.cookies = ctx.req.cookies;
    ctx.signedCookies = {};
    if (secret) {
      for (const [name, value] of Object.entries(ctx.cookies)) {
        const unsigned = readSignedCookie(value, secret);
        if (unsigned !== null) ctx.signedCookies[name] = unsigned;
      }
    }
    ctx.state.cookies = ctx.cookies;
    await next();
  };
}
