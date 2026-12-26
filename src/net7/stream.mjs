import { el, serializeXml } from "./xml.mjs";
import { NS, nextStanzaId } from "./stanza.mjs";
import { parseJid } from "./jid.mjs";
export class StreamError extends Error {
  constructor(condition, message = condition) {
    super(message);
    this.name = "StreamError";
    this.condition = condition;
  }
}
export function streamOpenElement(options = {}) {
  const attrs = {
    xmlns: NS.client,
    "xmlns:stream": NS.stream,
    version: "1.0",
  };
  if (options.to) attrs.to = parseJid(options.to).domain;
  if (options.from) attrs.from = options.from;
  if (options.id) attrs.id = options.id;
  if (options.lang) attrs["xml:lang"] = options.lang;
  const element = el("stream:stream", attrs);
  return `<stream:stream ${[...element.attrs].map(([k, v]) => `${k}="${v}"`).join(" ")}>`;
}
export function streamCloseXml() {
  return "</stream:stream>";
}
export function streamErrorElement(condition, text = "") {
  const children = [el(condition, { xmlns: "urn:ietf:params:xml:ns:xmpp-streams" })];
  if (text) children.push(el("text", { xmlns: "urn:ietf:params:xml:ns:xmpp-streams" }, text));
  return el("stream:error", {}, children);
}
export function parseStreamError(element) {
  const condition = element.elementChildren().find((child) => child.local !== "text");
  return {
    condition: condition?.local ?? "undefined-condition",
    text: element.child("text")?.text ?? "",
  };
}
export class StreamFeatures {
  constructor(options = {}) {
    this.startTls = options.startTls ?? false;
    this.startTlsRequired = options.startTlsRequired ?? false;
    this.mechanisms = options.mechanisms ?? [];
    this.bind = options.bind ?? false;
    this.session = options.session ?? false;
    this.sessionOptional = options.sessionOptional ?? true;
    this.carbons = options.carbons ?? false;
    this.rosterVersioning = options.rosterVersioning ?? false;
    this.sm = options.sm ?? false;
    this.csi = options.csi ?? false;
    this.preApproval = options.preApproval ?? false;
    this.extra = options.extra ?? [];
  }
  toElement() {
    const children = [];
    if (this.startTls) {
      const tlsChildren = this.startTlsRequired ? [el("required")] : [];
      children.push(el("starttls", { xmlns: NS.tls }, tlsChildren));
    }
    if (this.mechanisms.length > 0) {
      const mechanismEls = this.mechanisms.map((name) => el("mechanism", {}, name));
      children.push(el("mechanisms", { xmlns: NS.sasl }, mechanismEls));
    }
    if (this.bind) children.push(el("bind", { xmlns: NS.bind }));
    if (this.session) {
      const sessionChildren = this.sessionOptional ? [el("optional")] : [];
      children.push(el("session", { xmlns: NS.session }, sessionChildren));
    }
    if (this.carbons) children.push(el("enable", { xmlns: NS.carbons }));
    if (this.rosterVersioning) children.push(el("ver", { xmlns: "urn:xmpp:features:rosterver" }));
    if (this.sm) children.push(el("sm", { xmlns: "urn:xmpp:sm:3" }));
    if (this.csi) children.push(el("csi", { xmlns: "urn:xmpp:csi:0" }));
    if (this.preApproval) children.push(el("sub", { xmlns: "urn:xmpp:features:pre-approval" }));
    for (const extra of this.extra) children.push(extra);
    return el("stream:features", { "xmlns:stream": NS.stream }, children);
  }
  static fromElement(element) {
    const features = new StreamFeatures();
    const startTls = element.child("starttls", NS.tls);
    features.startTls = Boolean(startTls);
    features.startTlsRequired = Boolean(startTls?.child("required"));
    const mechanisms = element.child("mechanisms", NS.sasl);
    features.mechanisms = mechanisms ? mechanisms.childrenNamed("mechanism").map((m) => m.text) : [];
    features.bind = Boolean(element.child("bind", NS.bind));
    const session = element.child("session", NS.session);
    features.session = Boolean(session);
    features.sessionOptional = Boolean(session?.child("optional"));
    features.carbons = Boolean(element.child("enable", NS.carbons));
    features.rosterVersioning = Boolean(element.child("ver", "urn:xmpp:features:rosterver"));
    features.sm = Boolean(element.child("sm", "urn:xmpp:sm:3"));
    features.csi = Boolean(element.child("csi", "urn:xmpp:csi:0"));
    features.preApproval = Boolean(element.child("sub", "urn:xmpp:features:pre-approval"));
    return features;
  }
  chooseMechanism(preferred = ["SCRAM-SHA-1", "PLAIN"]) {
    for (const name of preferred) if (this.mechanisms.includes(name)) return name;
    return this.mechanisms[0] ?? "";
  }
}
export class TlsStub {
  constructor(options = {}) {
    this.offered = options.offered ?? false;
    this.required = options.required ?? false;
    this.active = false;
    this.honestNote = "TLS is not implemented in net7; transport stays plaintext";
  }
  startTlsElement() {
    return el("starttls", { xmlns: NS.tls });
  }
  proceedElement() {
    throw new StreamError("unsupported-stanza-type", this.honestNote);
  }
  failureElement() {
    return el("failure", { xmlns: NS.tls });
  }
  negotiate() {
    return { encrypted: false, note: this.honestNote };
  }
  assertPolicy(features) {
    if (features.startTlsRequired) {
      throw new StreamError("policy-violation", "server requires TLS but net7 TLS stub cannot encrypt");
    }
    return { encrypted: false, note: this.honestNote };
  }
}
export function bindRequestElement(resource = "", id = nextStanzaId("bind")) {
  const bindChildren = resource ? [el("resource", {}, resource)] : [];
  return el("iq", { type: "set", id }, [el("bind", { xmlns: NS.bind }, bindChildren)]);
}
export function parseBindRequest(iq) {
  const bind = iq.child("bind", NS.bind);
  if (!bind) return null;
  return { resource: bind.child("resource")?.text ?? "" };
}
export function bindResultElement(requestId, fullJid) {
  return el("iq", { type: "result", id: requestId }, [
    el("bind", { xmlns: NS.bind }, [el("jid", {}, fullJid)]),
  ]);
}
export function sessionRequestElement(id = nextStanzaId("session")) {
  return el("iq", { type: "set", id }, [el("session", { xmlns: NS.session })]);
}
export class StreamNegotiation {
  constructor(role = "client") {
    this.role = role;
    this.state = "closed";
    this.history = [];
    this.authenticatedUser = "";
    this.boundJid = "";
    this.encrypted = false;
    this.mechanism = "";
  }
  transition(next) {
    const allowed = {
      closed: ["stream-open-sent", "stream-open-received", "failed"],
      "stream-open-sent": ["features-received", "failed", "closed"],
      "stream-open-received": ["features-sent", "failed", "closed"],
      "features-received": ["authenticating", "binding", "failed", "closed"],
      "features-sent": ["authenticating", "binding", "failed", "closed"],
      authenticating: ["authenticated", "failed", "closed"],
      authenticated: ["stream-restarted", "failed", "closed"],
      "stream-restarted": ["features-received", "features-sent", "binding", "failed", "closed"],
      binding: ["bound", "failed", "closed"],
      bound: ["session", "ready", "closed", "failed"],
      session: ["ready", "closed", "failed"],
      ready: ["closed", "failed"],
      failed: ["closed"],
    };
    if (!allowed[this.state]?.includes(next)) {
      throw new StreamError("invalid-from", `negotiation ${this.state} -> ${next} not allowed`);
    }
    this.history.push(`${this.state}->${next}`);
    this.state = next;
    return this.state;
  }
  get ready() {
    return this.state === "ready" || this.state === "bound";
  }
}
export function serializeStanza(element) {
  return serializeXml(element);
}
export function keepAliveWhitespace() {
  return " ";
}
export function isKeepAlive(chunk) {
  return typeof chunk === "string" && chunk.trim() === "";
}
