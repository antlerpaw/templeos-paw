import { parseHTML, serializeDocument } from "./html.mjs";
import { StyleEngine, attachStyleAccessors } from "./style.mjs";
import { LayoutEngine, hitTest } from "./layout.mjs";
import { Painter } from "./paint.mjs";
import { Event, CustomEvent, MouseEvent, KeyboardEvent, InputEvent }
  from "./dom.mjs";
export function resolveURL(href, base) {
  try {
    return new URL(href, base).href;
  } catch {
    return null;
  }
}
export function parseURL(url) {
  const parsed = new URL(url);
  return { href: parsed.href, protocol: parsed.protocol,
    host: parsed.host, hostname: parsed.hostname, port: parsed.port,
    pathname: parsed.pathname, search: parsed.search, hash: parsed.hash,
    origin: parsed.origin, username: parsed.username,
    password: parsed.password };
}
export function isSameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}
export class History {
  constructor(initialURL = "about:blank") {
    this.entries = [{ url: initialURL, state: null, title: "" }];
    this.index = 0;
    this.onNavigate = null;
  }
  get length() {
    return this.entries.length;
  }
  get state() {
    return this.entries[this.index]?.state ?? null;
  }
  get current() {
    return this.entries[this.index];
  }
  pushState(state, title, url) {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({ url: url || this.current.url, state,
      title: title || "" });
    this.index++;
  }
  replaceState(state, title, url) {
    this.entries[this.index] = { url: url || this.current.url, state,
      title: title || this.current.title };
  }
  push(url, title = "") {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({ url, state: null, title });
    this.index++;
  }
  back() {
    return this.go(-1);
  }
  forward() {
    return this.go(1);
  }
  go(delta) {
    const target = this.index + delta;
    if (target < 0 || target >= this.entries.length) return null;
    this.index = target;
    const entry = this.current;
    if (this.onNavigate) this.onNavigate(entry, delta);
    return entry;
  }
  canGoBack() {
    return this.index > 0;
  }
  canGoForward() {
    return this.index < this.entries.length - 1;
  }
}
export class Cookie {
  constructor(name, value, attributes = {}) {
    this.name = name;
    this.value = value;
    this.domain = attributes.domain || "";
    this.path = attributes.path || "/";
    this.expires = attributes.expires || null;
    this.maxAge = attributes.maxAge ?? null;
    this.secure = Boolean(attributes.secure);
    this.httpOnly = Boolean(attributes.httpOnly);
    this.sameSite = attributes.sameSite || "Lax";
    this.hostOnly = attributes.hostOnly ?? true;
    this.createdAt = attributes.createdAt || Date.now();
  }
  isExpired(now = Date.now()) {
    if (this.maxAge !== null) {
      return this.maxAge <= 0 || now >= this.createdAt + this.maxAge * 1000;
    }
    if (this.expires) return now > this.expires;
    return false;
  }
  matches(url, now = Date.now()) {
    const parsed = new URL(url);
    if (this.isExpired(now)) return false;
    if (this.secure && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    const domain = this.domain.toLowerCase();
    if (this.hostOnly) {
      if (host !== domain) return false;
    } else if (host !== domain && !host.endsWith("." + domain)) {
      return false;
    }
    const path = parsed.pathname || "/";
    if (path === this.path) return true;
    if (path.startsWith(this.path)) {
      if (this.path.endsWith("/")) return true;
      if (path[this.path.length] === "/") return true;
    }
    return false;
  }
  toString() {
    return `${this.name}=${this.value}`;
  }
}
export function defaultCookiePath(pathname) {
  if (!pathname || !pathname.startsWith("/")) return "/";
  const lastSlash = pathname.lastIndexOf("/");
  if (lastSlash <= 0) return "/";
  return pathname.slice(0, lastSlash);
}
export class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  key(cookie) {
    return `${cookie.name}\0${cookie.domain}\0${cookie.path}`;
  }
  setCookie(header, url, now = Date.now()) {
    const parsed = new URL(url);
    const parts = String(header).split(";").map((p) => p.trim());
    const first = parts.shift();
    const eq = first.indexOf("=");
    if (eq < 0) return null;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) return null;
    const attrs = { domain: parsed.hostname, path: defaultCookiePath(parsed.pathname),
      hostOnly: true, createdAt: now };
    for (const part of parts) {
      const attrEq = part.indexOf("=");
      const attrName = (attrEq >= 0 ? part.slice(0, attrEq) : part)
        .trim().toLowerCase();
      const attrValue = attrEq >= 0 ? part.slice(attrEq + 1).trim() : "";
      if (attrName === "domain") {
        const domain = attrValue.replace(/^\./, "").toLowerCase();
        const host = parsed.hostname.toLowerCase();
        if (host !== domain && !host.endsWith("." + domain)) return null;
        attrs.domain = domain;
        attrs.hostOnly = false;
      } else if (attrName === "path") {
        attrs.path = attrValue.startsWith("/") ? attrValue :
          defaultCookiePath(parsed.pathname);
      } else if (attrName === "expires") {
        const time = Date.parse(attrValue);
        if (!Number.isNaN(time)) attrs.expires = time;
      } else if (attrName === "max-age") {
        const seconds = parseInt(attrValue, 10);
        if (!Number.isNaN(seconds)) attrs.maxAge = seconds;
      } else if (attrName === "secure") {
        attrs.secure = true;
      } else if (attrName === "httponly") {
        attrs.httpOnly = true;
      } else if (attrName === "samesite") {
        attrs.sameSite = attrValue || "Lax";
      }
    }
    if (name.startsWith("__Secure-") && !attrs.secure) return null;
    if (name.startsWith("__Host-") &&
        (!attrs.secure || attrs.path !== "/" || !attrs.hostOnly)) return null;
    const cookie = new Cookie(name, value, attrs);
    const key = this.key(cookie);
    if (cookie.isExpired(now)) {
      this.cookies.delete(key);
      return cookie;
    }
    this.cookies.set(key, cookie);
    return cookie;
  }
  getCookies(url, options = {}) {
    const now = options.now || Date.now();
    const out = [];
    for (const [key, cookie] of this.cookies) {
      if (cookie.isExpired(now)) {
        this.cookies.delete(key);
        continue;
      }
      if (!options.includeHttpOnly && cookie.httpOnly &&
          options.fromScript) continue;
      if (cookie.matches(url, now)) out.push(cookie);
    }
    out.sort((a, b) => b.path.length - a.path.length ||
      a.createdAt - b.createdAt);
    return out;
  }
  getCookieHeader(url) {
    return this.getCookies(url, { fromScript: true })
      .map((c) => c.toString()).join("; ");
  }
  getRequestHeader(url) {
    return this.getCookies(url, { includeHttpOnly: true })
      .map((c) => c.toString()).join("; ");
  }
  delete(name, url) {
    const parsed = new URL(url);
    for (const [key, cookie] of this.cookies) {
      if (cookie.name === name &&
          (cookie.domain === parsed.hostname)) this.cookies.delete(key);
    }
  }
  clear() {
    this.cookies.clear();
  }
  get size() {
    return this.cookies.size;
  }
}
export class Storage {
  constructor() {
    this._map = new Map();
  }
  get length() {
    return this._map.size;
  }
  key(index) {
    return [...this._map.keys()][index] ?? null;
  }
  getItem(key) {
    const k = String(key);
    return this._map.has(k) ? this._map.get(k) : null;
  }
  setItem(key, value) {
    const k = String(key);
    const v = String(value);
    const size = [...this._map.entries()]
      .reduce((sum, [a, b]) => sum + a.length + b.length, 0) +
      k.length + v.length;
    if (size > 5 * 1024 * 1024) {
      const err = new Error("storage quota exceeded");
      err.name = "QuotaExceededError";
      throw err;
    }
    this._map.set(k, v);
  }
  removeItem(key) {
    this._map.delete(String(key));
  }
  clear() {
    this._map.clear();
  }
  keys() {
    return [...this._map.keys()];
  }
}
export class FormData {
  constructor(form = null, submitter = null) {
    this._entries = [];
    if (form) {
      for (const [name, value] of successfulControls(form, submitter)) {
        this.append(name, value);
      }
    }
  }
  append(name, value) {
    this._entries.push([String(name), String(value)]);
  }
  set(name, value) {
    const key = String(name);
    let replaced = false;
    this._entries = this._entries.filter(([n]) => {
      if (n !== key) return true;
      if (!replaced) {
        replaced = true;
        return true;
      }
      return false;
    });
    if (replaced) {
      const idx = this._entries.findIndex(([n]) => n === key);
      this._entries[idx][1] = String(value);
    } else {
      this.append(key, value);
    }
  }
  get(name) {
    const found = this._entries.find(([n]) => n === String(name));
    return found ? found[1] : null;
  }
  getAll(name) {
    return this._entries.filter(([n]) => n === String(name))
      .map(([, v]) => v);
  }
  has(name) {
    return this._entries.some(([n]) => n === String(name));
  }
  delete(name) {
    this._entries = this._entries.filter(([n]) => n !== String(name));
  }
  entries() {
    return this._entries[Symbol.iterator]();
  }
  keys() {
    return this._entries.map(([n]) => n)[Symbol.iterator]();
  }
  values() {
    return this._entries.map(([, v]) => v)[Symbol.iterator]();
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  toString() {
    return encodeFormUrlEncoded(this._entries);
  }
}
export function encodeFormComponent(value) {
  return encodeURIComponent(String(value))
    .replace(/%20/g, "+")
    .replace(/!/g, "%21").replace(/'/g, "%27")
    .replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/~/g, "%7E");
}
export function encodeFormUrlEncoded(entries) {
  return entries.map(([name, value]) =>
    `${encodeFormComponent(name)}=${encodeFormComponent(value)}`).join("&");
}
export function decodeFormUrlEncoded(body) {
  if (!body) return [];
  return String(body).split("&").filter(Boolean).map((pair) => {
    const eq = pair.indexOf("=");
    const decode = (s) => decodeURIComponent(s.replace(/\+/g, " "));
    if (eq < 0) return [decode(pair), ""];
    return [decode(pair.slice(0, eq)), decode(pair.slice(eq + 1))];
  });
}
export function formControls(form) {
  const document = form.ownerDocument;
  const all = document ? document.querySelectorAll(
    "input, select, textarea, button, fieldset, output") : [];
  return all.filter((el) => el.form === form);
}
export function isDisabledByFieldset(element) {
  let node = element.parentElement;
  while (node) {
    if (node.localName === "fieldset" && node.hasAttribute("disabled")) {
      const legend = node.children.find((c) => c.localName === "legend");
      if (!legend || !legend.contains(element)) return true;
    }
    node = node.parentElement;
  }
  return false;
}
export function successfulControls(form, submitter = null) {
  const entries = [];
  for (const el of formControls(form)) {
    const name = el.getAttribute("name");
    if (!name && el !== submitter) continue;
    if (el.disabled || isDisabledByFieldset(el)) continue;
    if (el.localName === "fieldset" || el.localName === "output") continue;
    if (el.localName === "button") {
      if (el !== submitter || !name) continue;
      entries.push([name, el.getAttribute("value") || ""]);
      continue;
    }
    if (el.localName === "input") {
      const type = el.type;
      if (["button", "reset"].includes(type)) continue;
      if (type === "submit" || type === "image") {
        if (el !== submitter || !name) continue;
        entries.push([name, el.getAttribute("value") || ""]);
        continue;
      }
      if ((type === "checkbox" || type === "radio") && !el.checked) continue;
      if (type === "file") {
        entries.push([name, el.value || ""]);
        continue;
      }
      entries.push([name, el.value]);
      continue;
    }
    if (el.localName === "select") {
      const options = el.querySelectorAll("option");
      const multiple = el.hasAttribute("multiple");
      let any = false;
      for (const opt of options) {
        if (opt.disabled) continue;
        if (opt.selected || opt.hasAttribute("selected")) {
          entries.push([name,
            opt.getAttribute("value") ?? opt.textContent.trim()]);
          any = true;
          if (!multiple) break;
        }
      }
      if (!any && !multiple && options.length) {
        const first = options.find((o) => !o.disabled) || options[0];
        entries.push([name,
          first.getAttribute("value") ?? first.textContent.trim()]);
      }
      continue;
    }
    if (el.localName === "textarea") {
      entries.push([name, el.value.replace(/\n/g, "\r\n")]);
    }
  }
  return entries;
}
export class ValidityState {
  constructor(flags = {}) {
    this.valueMissing = Boolean(flags.valueMissing);
    this.typeMismatch = Boolean(flags.typeMismatch);
    this.patternMismatch = Boolean(flags.patternMismatch);
    this.tooLong = Boolean(flags.tooLong);
    this.tooShort = Boolean(flags.tooShort);
    this.rangeUnderflow = Boolean(flags.rangeUnderflow);
    this.rangeOverflow = Boolean(flags.rangeOverflow);
    this.stepMismatch = Boolean(flags.stepMismatch);
    this.badInput = Boolean(flags.badInput);
    this.customError = Boolean(flags.customError);
  }
  get valid() {
    return !this.valueMissing && !this.typeMismatch && !this.patternMismatch &&
      !this.tooLong && !this.tooShort && !this.rangeUnderflow &&
      !this.rangeOverflow && !this.stepMismatch && !this.badInput &&
      !this.customError;
  }
}
export function validateControl(element) {
  const flags = {};
  if (element._customValidity) flags.customError = true;
  const tag = element.localName;
  if (!["input", "select", "textarea"].includes(tag)) {
    return new ValidityState(flags);
  }
  if (element.disabled || element.readOnly) return new ValidityState(flags);
  const type = tag === "input" ? element.type : tag;
  if (["hidden", "submit", "button", "reset", "image"].includes(type)) {
    return new ValidityState(flags);
  }
  const value = element.value ?? "";
  if (element.required) {
    if (type === "checkbox" && !element.checked) flags.valueMissing = true;
    else if (type === "radio") {
      const name = element.getAttribute("name");
      const group = element.ownerDocument
        ?.querySelectorAll("input[type=radio]") || [];
      const anyChecked = group.some((r) =>
        r.getAttribute("name") === name && r.checked);
      if (!anyChecked) flags.valueMissing = true;
    } else if (value === "") flags.valueMissing = true;
  }
  if (value !== "") {
    if (type === "email") {
      const emails = element.hasAttribute("multiple") ?
        value.split(",").map((s) => s.trim()) : [value];
      const emailRe = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
      if (!emails.every((e) => emailRe.test(e))) flags.typeMismatch = true;
    }
    if (type === "url") {
      try {
        new URL(value);
      } catch {
        flags.typeMismatch = true;
      }
    }
    if (type === "number" || type === "range") {
      const num = Number(value);
      if (Number.isNaN(num)) flags.badInput = true;
      else {
        const min = parseFloat(element.getAttribute("min"));
        const max = parseFloat(element.getAttribute("max"));
        if (!Number.isNaN(min) && num < min) flags.rangeUnderflow = true;
        if (!Number.isNaN(max) && num > max) flags.rangeOverflow = true;
        const stepAttr = element.getAttribute("step");
        if (stepAttr && stepAttr !== "any") {
          const step = parseFloat(stepAttr);
          const base = Number.isNaN(min) ? 0 : min;
          if (step > 0) {
            const quotient = (num - base) / step;
            if (Math.abs(quotient - Math.round(quotient)) > 1e-9) {
              flags.stepMismatch = true;
            }
          }
        }
      }
    }
    if (type === "date") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
          Number.isNaN(Date.parse(value))) flags.badInput = true;
      else {
        const min = element.getAttribute("min");
        const max = element.getAttribute("max");
        if (min && value < min) flags.rangeUnderflow = true;
        if (max && value > max) flags.rangeOverflow = true;
      }
    }
    const pattern = element.getAttribute("pattern");
    if (pattern) {
      try {
        const re = new RegExp(`^(?:${pattern})$`, "u");
        if (!re.test(value)) flags.patternMismatch = true;
      } catch {
        // invalid pattern is ignored
      }
    }
    const maxLength = parseInt(element.getAttribute("maxlength"), 10);
    if (!Number.isNaN(maxLength) && value.length > maxLength) {
      flags.tooLong = true;
    }
    const minLength = parseInt(element.getAttribute("minlength"), 10);
    if (!Number.isNaN(minLength) && value.length < minLength) {
      flags.tooShort = true;
    }
  }
  return new ValidityState(flags);
}
export function validationMessage(element) {
  const validity = validateControl(element);
  if (validity.valid) return "";
  if (element._customValidity) return element._customValidity;
  if (validity.valueMissing) return "Please fill out this field.";
  if (validity.typeMismatch && element.type === "email") {
    return "Please include an '@' in the email address.";
  }
  if (validity.typeMismatch) return "Please enter a valid value.";
  if (validity.patternMismatch) return "Please match the requested format.";
  if (validity.tooLong) return "Please shorten this text.";
  if (validity.tooShort) return "Please lengthen this text.";
  if (validity.rangeUnderflow) {
    return `Value must be greater than or equal to ${element.getAttribute("min")}.`;
  }
  if (validity.rangeOverflow) {
    return `Value must be less than or equal to ${element.getAttribute("max")}.`;
  }
  if (validity.stepMismatch) return "Please enter a valid value.";
  if (validity.badInput) return "Please enter a valid value.";
  return "Invalid value.";
}
export class Browser {
  constructor(options = {}) {
    this.viewportWidth = options.width ?? 1024;
    this.viewportHeight = options.height ?? 768;
    this.loader = options.loader || null;
    this.resources = new Map(Object.entries(options.resources || {}));
    this.cookieJar = new CookieJar();
    this.localStorageByOrigin = new Map();
    this.sessionStorageByOrigin = new Map();
    this.history = new History();
    this.document = null;
    this.url = "about:blank";
    this.styleEngine = new StyleEngine({ width: this.viewportWidth,
      height: this.viewportHeight, colorScheme: options.colorScheme });
    this.layoutEngine = new LayoutEngine({ width: this.viewportWidth,
      height: this.viewportHeight });
    this.painter = new Painter({ width: this.viewportWidth,
      height: this.viewportHeight });
    this.rootBox = null;
    this.styles = new Map();
    this.scrollX = 0;
    this.scrollY = 0;
    this.visited = new Set();
    this.onNavigate = options.onNavigate || null;
    this.history.onNavigate = (entry) => {
      this.loadURL(entry.url, { push: false, fromHistory: true });
    };
  }
  storageFor(kind, url = this.url) {
    let origin;
    try {
      origin = new URL(url).origin;
    } catch {
      origin = "null";
    }
    const map = kind === "local" ?
      this.localStorageByOrigin : this.sessionStorageByOrigin;
    if (!map.has(origin)) map.set(origin, new Storage());
    return map.get(origin);
  }
  get localStorage() {
    return this.storageFor("local");
  }
  get sessionStorage() {
    return this.storageFor("session");
  }
  async fetchResource(url) {
    if (this.resources.has(url)) return this.resources.get(url);
    if (this.loader) {
      const result = await this.loader(url, {
        headers: { cookie: this.cookieJar.getRequestHeader(url) },
      });
      if (typeof result === "string") return result;
      if (result && typeof result === "object") {
        if (result.setCookie) {
          const cookies = Array.isArray(result.setCookie) ?
            result.setCookie : [result.setCookie];
          for (const header of cookies) this.cookieJar.setCookie(header, url);
        }
        if (result.redirect) return this.fetchResource(
          resolveURL(result.redirect, url));
        return result.body ?? "";
      }
      return "";
    }
    if (url.startsWith("data:")) {
      const comma = url.indexOf(",");
      const meta = url.slice(5, comma);
      const data = url.slice(comma + 1);
      return meta.includes("base64") ?
        atob(data) : decodeURIComponent(data);
    }
    if (url === "about:blank") return "<html><head></head><body></body></html>";
    throw new Error(`no loader for ${url}`);
  }
  async navigate(url, options = {}) {
    const resolved = resolveURL(url, this.url === "about:blank" ?
      "https://example.invalid/" : this.url) || url;
    return this.loadURL(resolved, options);
  }
  async loadURL(url, options = {}) {
    const html = options.html ?? await this.fetchResource(url);
    return this.loadHTML(html, url, options);
  }
  async loadHTML(html, url = "about:blank", options = {}) {
    this.url = url;
    this.visited.add(url);
    this.document = parseHTML(html, url);
    this.document.cookieJar = this.cookieJar;
    this.document.defaultView = this.windowProxy();
    this.document._checkValidity = (el) => validateControl(el).valid;
    this.document._activationBehavior = (el, event) =>
      this.activationBehavior(el, event);
    await this.loadSubresources();
    this.render();
    attachStyleAccessors(this.document);
    if (options.push !== false && !options.fromHistory) {
      if (this.history.current.url === "about:blank" &&
          this.history.length === 1) {
        this.history.replaceState(null, this.document.title, url);
      } else if (this.history.current.url !== url) {
        this.history.push(url, this.document.title);
      }
    }
    this.document.readyState = "complete";
    this.document.dispatchEvent(new Event("DOMContentLoaded",
      { bubbles: true }));
    if (this.onNavigate) this.onNavigate(url, this.document);
    return this.document;
  }
  async loadSubresources() {
    for (const link of this.document.querySelectorAll("link")) {
      const rel = (link.getAttribute("rel") || "").toLowerCase();
      if (!rel.split(/\s+/).includes("stylesheet")) continue;
      const href = resolveURL(link.getAttribute("href") || "", this.url);
      if (!href) continue;
      try {
        const css = await this.fetchResource(href);
        this.styleEngine.addExternalSheet(link.getAttribute("href"), css);
        this.styleEngine.addExternalSheet(href, css);
      } catch {
        // missing stylesheet does not block rendering
      }
    }
    for (const anchor of this.document.querySelectorAll("a[href]")) {
      const href = resolveURL(anchor.getAttribute("href"), this.url);
      if (href && this.visited.has(href)) anchor._visited = true;
    }
  }
  render() {
    if (!this.document) return null;
    this.styles = this.styleEngine.computeDocument(this.document);
    this.layoutEngine.styles = this.styles;
    this.rootBox = this.layoutEngine.layoutDocument(this.document);
    return this.rootBox;
  }
  paint() {
    if (!this.rootBox) this.render();
    this.painter.scrollX = this.scrollX;
    this.painter.scrollY = this.scrollY;
    return this.painter.paint(this.rootBox);
  }
  screenshot() {
    return this.paint().framebuffer;
  }
  getComputedStyle(element) {
    if (!element._computedStyle) this.render();
    return element._computedStyle;
  }
  windowProxy() {
    const browser = this;
    return {
      get document() { return browser.document; },
      get location() { return browser.location; },
      get history() { return browser.history; },
      get localStorage() { return browser.localStorage; },
      get sessionStorage() { return browser.sessionStorage; },
      get innerWidth() { return browser.viewportWidth; },
      get innerHeight() { return browser.viewportHeight; },
      get scrollX() { return browser.scrollX; },
      get scrollY() { return browser.scrollY; },
      scrollTo(x, y) { browser.scrollTo(x, y); },
      addEventListener() {},
      removeEventListener() {},
    };
  }
  get location() {
    const browser = this;
    let parsed;
    try {
      parsed = new URL(this.url);
    } catch {
      parsed = new URL("about:blank");
    }
    return { href: this.url, protocol: parsed.protocol, host: parsed.host,
      hostname: parsed.hostname, pathname: parsed.pathname,
      search: parsed.search, hash: parsed.hash, origin: parsed.origin,
      assign(url) { browser.navigate(url); },
      replace(url) { browser.navigate(url, { push: false }); },
      reload() { browser.loadURL(browser.url, { push: false }); },
      toString() { return browser.url; } };
  }
  scrollTo(x, y) {
    const maxY = Math.max(0, (this.rootBox?.height || 0) - this.viewportHeight);
    const maxX = Math.max(0, (this.rootBox?.width || 0) - this.viewportWidth);
    this.scrollX = Math.max(0, Math.min(maxX, x));
    this.scrollY = Math.max(0, Math.min(maxY, y));
  }
  scrollBy(dx, dy) {
    this.scrollTo(this.scrollX + dx, this.scrollY + dy);
  }
  resize(width, height) {
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.styleEngine.setViewport(width, height);
    this.layoutEngine.viewportWidth = width;
    this.layoutEngine.viewportHeight = height;
    this.painter.viewportWidth = width;
    this.painter.viewportHeight = height;
    this.render();
  }
  elementFromPoint(x, y) {
    const box = hitTest(this.rootBox, x + this.scrollX, y + this.scrollY);
    return box ? box.element : null;
  }
  clickAt(x, y) {
    const element = this.elementFromPoint(x, y);
    if (!element) return null;
    element.dispatchEvent(new MouseEvent("mousedown",
      { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    if (element.tabIndex >= 0) element.focus();
    element.dispatchEvent(new MouseEvent("mouseup",
      { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    element.click();
    return element;
  }
  activationBehavior(element, event) {
    const tag = element.localName;
    if ((tag === "a" || tag === "area") && element.hasAttribute("href")) {
      const href = element.getAttribute("href");
      if (href.startsWith("#")) {
        const target = this.document.getElementById(
          decodeURIComponent(href.slice(1)));
        if (target?._layoutBox) this.scrollTo(0, target._layoutBox.y);
        const newURL = resolveURL(href, this.url);
        if (newURL) {
          this.url = newURL;
          this.history.push(newURL, this.document.title);
        }
        return;
      }
      if (href.startsWith("javascript:")) return;
      const resolved = resolveURL(href, this.url);
      if (resolved) {
        const navigation = this.navigate(resolved);
        if (navigation?.catch) navigation.catch(() => {});
      }
      return;
    }
    if (tag === "label") {
      const forId = element.getAttribute("for");
      const control = forId ? this.document.getElementById(forId) :
        element.querySelector("input, select, textarea, button");
      if (control && control !== element) control.click();
      return;
    }
    if (tag === "input") {
      const type = element.type;
      if (type === "checkbox") {
        element.checked = !element.checked;
        element.dispatchEvent(new InputEvent("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        this.render();
      } else if (type === "radio") {
        const name = element.getAttribute("name");
        for (const radio of this.document
            .querySelectorAll("input[type=radio]")) {
          if (radio.getAttribute("name") === name &&
              radio.form === element.form) radio.checked = false;
        }
        element.checked = true;
        element.dispatchEvent(new InputEvent("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        this.render();
      } else if (type === "submit" || type === "image") {
        if (element.form) this.submitForm(element.form, element);
      } else if (type === "reset") {
        if (element.form) this.resetForm(element.form);
      }
      return;
    }
    if (tag === "button") {
      const type = element.type;
      if (type === "submit" && element.form) {
        this.submitForm(element.form, element);
      } else if (type === "reset" && element.form) {
        this.resetForm(element.form);
      }
      return;
    }
    if (tag === "summary") {
      const details = element.parentElement;
      if (details?.localName === "details") {
        details.toggleAttribute("open");
        details.dispatchEvent(new Event("toggle"));
        this.render();
      }
    }
    void event;
  }
  resetForm(form) {
    const event = new Event("reset", { bubbles: true, cancelable: true });
    if (!form.dispatchEvent(event)) return false;
    for (const el of formControls(form)) {
      if (el.localName === "input") {
        el.value = el.getAttribute("value") || "";
        el.checked = el.hasAttribute("checked");
      } else if (el.localName === "textarea") {
        el.value = el.textContent;
      } else if (el.localName === "select") {
        for (const opt of el.querySelectorAll("option")) {
          opt.selected = opt.hasAttribute("selected");
        }
      }
    }
    this.render();
    return true;
  }
  checkFormValidity(form) {
    const invalid = [];
    for (const el of formControls(form)) {
      if (!validateControl(el).valid) invalid.push(el);
    }
    return invalid;
  }
  reportValidity(form) {
    const invalid = this.checkFormValidity(form);
    for (const el of invalid) {
      el.dispatchEvent(new Event("invalid", { cancelable: true }));
    }
    if (invalid.length && invalid[0].focus) invalid[0].focus();
    return invalid.length === 0;
  }
  buildSubmission(form, submitter = null) {
    const method = (submitter?.getAttribute("formmethod") ||
      form.getAttribute("method") || "get").toLowerCase();
    const actionRaw = submitter?.getAttribute("formaction") ||
      form.getAttribute("action") || this.url;
    const action = resolveURL(actionRaw, this.url) || this.url;
    const enctype = (submitter?.getAttribute("formenctype") ||
      form.getAttribute("enctype") ||
      "application/x-www-form-urlencoded").toLowerCase();
    const entries = successfulControls(form, submitter);
    if (method === "dialog") {
      return { method, url: action, entries, body: null, enctype };
    }
    if (method === "get") {
      const parsed = new URL(action);
      parsed.search = encodeFormUrlEncoded(entries);
      return { method, url: parsed.href, entries, body: null, enctype };
    }
    let body;
    if (enctype === "multipart/form-data") {
      const boundary = "----WebEngineBoundary7MA4YWxkTrZu0gW";
      body = entries.map(([name, value]) =>
        `--${boundary}\r\nContent-Disposition: form-data; ` +
        `name="${name}"\r\n\r\n${value}\r\n`).join("") +
        `--${boundary}--\r\n`;
      return { method, url: action, entries, body,
        enctype: `multipart/form-data; boundary=${boundary}` };
    }
    if (enctype === "text/plain") {
      body = entries.map(([name, value]) => `${name}=${value}`).join("\r\n");
    } else {
      body = encodeFormUrlEncoded(entries);
    }
    return { method, url: action, entries, body, enctype };
  }
  async submitForm(form, submitter = null) {
    const noValidate = form.hasAttribute("novalidate") ||
      submitter?.hasAttribute("formnovalidate");
    if (!noValidate && !this.reportValidity(form)) return null;
    const event = new CustomEvent("submit",
      { bubbles: true, cancelable: true, detail: { submitter } });
    event.submitter = submitter;
    if (!form.dispatchEvent(event)) return null;
    const submission = this.buildSubmission(form, submitter);
    if (submission.method === "dialog") {
      const dialog = form.closest("dialog");
      if (dialog) dialog.removeAttribute("open");
      return submission;
    }
    if (submission.method === "get") {
      await this.navigate(submission.url);
    } else if (this.loader) {
      const result = await this.loader(submission.url, {
        method: "POST", body: submission.body,
        headers: { "content-type": submission.enctype,
          cookie: this.cookieJar.getRequestHeader(submission.url) },
      });
      const html = typeof result === "string" ? result : result?.body ?? "";
      await this.loadHTML(html, submission.url);
    } else if (this.resources.has(submission.url)) {
      await this.navigate(submission.url);
    }
    return submission;
  }
  tabOrder() {
    const focusable = this.document.querySelectorAll(
      "a[href], button, input, select, textarea, [tabindex]");
    const visible = focusable.filter((el) => {
      if (el.disabled) return false;
      if (el.localName === "input" && el.type === "hidden") return false;
      const style = el._computedStyle;
      if (style && (style.keyword("display") === "none" ||
          style.keyword("visibility") === "hidden")) return false;
      return el.tabIndex >= 0;
    });
    const positive = visible.filter((el) => el.tabIndex > 0)
      .sort((a, b) => a.tabIndex - b.tabIndex);
    const zero = visible.filter((el) => el.tabIndex === 0);
    return [...positive, ...zero];
  }
  focusNext(reverse = false) {
    const order = this.tabOrder();
    if (!order.length) return null;
    const current = this.document.activeElement;
    const idx = order.indexOf(current);
    let next;
    if (idx < 0) next = reverse ? order.at(-1) : order[0];
    else next = order[(idx + (reverse ? -1 : 1) + order.length) % order.length];
    next.focus();
    return next;
  }
  typeText(text) {
    const element = this.document.activeElement;
    if (!element) return false;
    for (const ch of String(text)) {
      const proceed = element.dispatchEvent(new KeyboardEvent("keydown",
        { bubbles: true, cancelable: true, key: ch }));
      if (proceed && (element.localName === "input" ||
          element.localName === "textarea")) {
        const maxLength = parseInt(element.getAttribute("maxlength"), 10);
        if (Number.isNaN(maxLength) || element.value.length < maxLength) {
          element.value = element.value + ch;
          element.dispatchEvent(new InputEvent("input",
            { bubbles: true, data: ch, inputType: "insertText" }));
        }
      }
      element.dispatchEvent(new KeyboardEvent("keyup",
        { bubbles: true, key: ch }));
    }
    this.render();
    return true;
  }
  pressKey(key) {
    const element = this.document.activeElement || this.document.body;
    const event = new KeyboardEvent("keydown",
      { bubbles: true, cancelable: true, key });
    const proceed = element.dispatchEvent(event);
    if (proceed) {
      if (key === "Tab") this.focusNext(event.shiftKey);
      else if (key === "Backspace" &&
          (element.localName === "input" || element.localName === "textarea")) {
        element.value = element.value.slice(0, -1);
        element.dispatchEvent(new InputEvent("input",
          { bubbles: true, inputType: "deleteContentBackward" }));
      } else if (key === "Enter") {
        if (element.localName === "textarea") {
          element.value += "\n";
          element.dispatchEvent(new InputEvent("input", { bubbles: true }));
        } else if (element.form) {
          const submitter = formControls(element.form).find((el) =>
            (el.localName === "button" && el.type === "submit") ||
            (el.localName === "input" && el.type === "submit"));
          this.submitForm(element.form, submitter || null);
        } else if (element.localName === "button" ||
            element.localName === "a") {
          element.click();
        }
      } else if (key === " " && (element.localName === "button" ||
          element.localName === "input" &&
          ["checkbox", "radio"].includes(element.type))) {
        element.click();
      } else if (key === "ArrowDown") this.scrollBy(0, 40);
      else if (key === "ArrowUp") this.scrollBy(0, -40);
      else if (key === "PageDown") this.scrollBy(0, this.viewportHeight);
      else if (key === "PageUp") this.scrollBy(0, -this.viewportHeight);
      else if (key === "Home") this.scrollTo(0, 0);
      else if (key === "End") this.scrollTo(0, Number.MAX_SAFE_INTEGER);
    }
    element.dispatchEvent(new KeyboardEvent("keyup",
      { bubbles: true, key }));
    this.render();
    return proceed;
  }
  findText(query) {
    const needle = String(query).toLowerCase();
    const matches = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          const haystack = child.data.toLowerCase();
          let idx = haystack.indexOf(needle);
          while (idx >= 0 && needle) {
            matches.push({ node: child, index: idx,
              element: child.parentElement });
            idx = haystack.indexOf(needle, idx + needle.length);
          }
        } else if (child.nodeType === 1 &&
            child.localName !== "script" && child.localName !== "style") {
          walk(child);
        }
      }
    };
    if (this.document?.body) walk(this.document.body);
    return matches;
  }
  serialize() {
    return this.document ? serializeDocument(this.document) : "";
  }
  back() {
    return this.history.back();
  }
  forward() {
    return this.history.forward();
  }
}
