export class JidError extends Error {
  constructor(message) {
    super(message);
    this.name = "JidError";
  }
}
const LOCAL_FORBIDDEN = new Set([..."\"&'/:<>@"]);
const DOMAIN_FORBIDDEN = new Set([..."_!#$%^&*()+=[]{}|\\;:'\"<>,/?`~ "]);
export function stringprepLite(value, options = {}) {
  let text = String(value).normalize("NFKC");
  text = text.replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "");
  if (options.lowercase) text = text.toLowerCase();
  if (options.stripSpaces) text = text.replace(/\s+/g, "");
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x20 || code === 0x7f) throw new JidError("control character in JID part");
    if (code >= 0xd800 && code <= 0xdfff) throw new JidError("surrogate in JID part");
  }
  return text;
}
export function validateLocalpart(local) {
  if (local === "") throw new JidError("empty localpart");
  if (local.length > 1023) throw new JidError("localpart too long");
  for (const ch of local) {
    if (LOCAL_FORBIDDEN.has(ch)) throw new JidError(`forbidden localpart character ${ch}`);
  }
  if (local.startsWith(".") || local.endsWith(".")) throw new JidError("localpart dot edge");
  if (local.includes("..")) throw new JidError("localpart consecutive dots");
  return local;
}
export function validateDomain(domain) {
  if (domain === "") throw new JidError("empty domainpart");
  if (domain.length > 253) throw new JidError("domainpart too long");
  if (domain.startsWith(".") || domain.endsWith(".")) throw new JidError("domainpart dot edge");
  for (const label of domain.split(".")) {
    if (label === "") throw new JidError("empty domain label");
    if (label.length > 63) throw new JidError("domain label too long");
    if (label.startsWith("-") || label.endsWith("-")) throw new JidError("domain label hyphen edge");
    for (const ch of label) {
      if (DOMAIN_FORBIDDEN.has(ch)) throw new JidError(`forbidden domain character ${ch}`);
    }
  }
  return domain;
}
export function validateResource(resource) {
  if (resource === "") throw new JidError("empty resourcepart");
  if (resource.length > 1023) throw new JidError("resourcepart too long");
  return resource;
}
export function punycodeEncodeLabel(label) {
  if (/^[a-z0-9-]+$/.test(label)) return label;
  const input = [...label].map((ch) => ch.codePointAt(0));
  let output = input.filter((code) => code < 0x80).map((code) => String.fromCodePoint(code)).join("");
  const basicLength = output.length;
  if (basicLength > 0) output += "-";
  let n = 128;
  let delta = 0;
  let bias = 72;
  let handled = basicLength;
  while (handled < input.length) {
    let m = Infinity;
    for (const code of input) if (code >= n && code < m) m = code;
    delta += (m - n) * (handled + 1);
    n = m;
    for (const code of input) {
      if (code < n) delta++;
      if (code === n) {
        let q = delta;
        for (let k = 36;; k += 36) {
          const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
          if (q < t) break;
          output += punyDigit(t + ((q - t) % (36 - t)));
          q = Math.floor((q - t) / (36 - t));
        }
        output += punyDigit(q);
        bias = adaptBias(delta, handled + 1, handled === basicLength);
        delta = 0;
        handled++;
      }
    }
    delta++;
    n++;
  }
  return `xn--${output}`;
}
function punyDigit(value) {
  return value < 26 ? String.fromCharCode(97 + value) : String.fromCharCode(48 + value - 26);
}
function adaptBias(delta, numPoints, firstTime) {
  let value = firstTime ? Math.floor(delta / 700) : Math.floor(delta / 2);
  value += Math.floor(value / numPoints);
  let k = 0;
  while (value > 455) {
    value = Math.floor(value / 35);
    k += 36;
  }
  return k + Math.floor((36 * value) / (value + 38));
}
export function toAsciiDomain(domain) {
  return domain.split(".").map((label) => punycodeEncodeLabel(label)).join(".");
}
export class Jid {
  constructor(local, domain, resource = "") {
    this.local = local ?? "";
    this.domain = domain ?? "";
    this.resource = resource ?? "";
    Object.freeze(this);
  }
  get bare() {
    return this.local ? `${this.local}@${this.domain}` : this.domain;
  }
  get full() {
    return this.resource ? `${this.bare}/${this.resource}` : this.bare;
  }
  get isBare() {
    return this.resource === "";
  }
  get isDomain() {
    return this.local === "";
  }
  withResource(resource) {
    return new Jid(this.local, this.domain, validateResource(stringprepLite(resource)));
  }
  withoutResource() {
    return new Jid(this.local, this.domain, "");
  }
  equals(other) {
    const parsed = typeof other === "string" ? parseJid(other) : other;
    return this.full === parsed.full;
  }
  bareEquals(other) {
    const parsed = typeof other === "string" ? parseJid(other) : other;
    return this.bare === parsed.bare;
  }
  toString() {
    return this.full;
  }
  toJSON() {
    return this.full;
  }
}
export function parseJid(input) {
  if (input instanceof Jid) return input;
  if (typeof input !== "string" || input === "") throw new JidError("empty JID");
  if (input.length > 3071) throw new JidError("JID too long");
  const slash = input.indexOf("/");
  const barePart = slash === -1 ? input : input.slice(0, slash);
  const resourceRaw = slash === -1 ? "" : input.slice(slash + 1);
  const at = barePart.lastIndexOf("@");
  let local = "";
  let domainRaw = barePart;
  if (at !== -1) {
    local = barePart.slice(0, at);
    domainRaw = barePart.slice(at + 1);
    if (local === "") throw new JidError("empty localpart");
  }
  local = local ? validateLocalpart(stringprepLite(local, { lowercase: true })) : "";
  const domainPrepared = stringprepLite(domainRaw, { lowercase: true, stripSpaces: true });
  const domain = validateDomain(toAsciiDomain(domainPrepared));
  const resource = resourceRaw ? validateResource(stringprepLite(resourceRaw)) : "";
  if (slash !== -1 && resource === "") throw new JidError("empty resourcepart");
  return new Jid(local, domain, resource);
}
export function isValidJid(input) {
  try {
    parseJid(input);
    return true;
  } catch {
    return false;
  }
}
export function bareJid(input) {
  return parseJid(input).bare;
}
export function localpartOf(input) {
  return parseJid(input).local;
}
export function domainOf(input) {
  return parseJid(input).domain;
}
export function resourceOf(input) {
  return parseJid(input).resource;
}
const LOCAL_ESCAPES = new Map([
  [" ", "\\20"],
  ['"', "\\22"],
  ["&", "\\26"],
  ["'", "\\27"],
  ["/", "\\2f"],
  [":", "\\3a"],
  ["<", "\\3c"],
  [">", "\\3e"],
  ["@", "\\40"],
  ["\\", "\\5c"],
]);
export function escapeLocalpart(local) {
  let out = "";
  for (const ch of String(local)) out += LOCAL_ESCAPES.get(ch) ?? ch;
  return out;
}
export function unescapeLocalpart(local) {
  const reverse = new Map([...LOCAL_ESCAPES].map(([ch, esc]) => [esc, ch]));
  return String(local).replace(/\\(?:20|22|26|27|2f|3a|3c|3e|40|5c)/gi, (match) => {
    return reverse.get(match.toLowerCase()) ?? match;
  });
}
export function compareJids(a, b) {
  const left = parseJid(a).full;
  const right = parseJid(b).full;
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
export function roomJid(room, service, nick = "") {
  const local = validateLocalpart(stringprepLite(room, { lowercase: true }));
  const domain = validateDomain(toAsciiDomain(stringprepLite(service, { lowercase: true })));
  return new Jid(local, domain, nick ? validateResource(stringprepLite(nick)) : "");
}
