import { el, XmlPullParser, XmlError } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
export const STREAM_ERRORS = Object.freeze([
  "bad-format",
  "bad-namespace-prefix",
  "conflict",
  "connection-timeout",
  "host-gone",
  "host-unknown",
  "improper-addressing",
  "internal-server-error",
  "invalid-from",
  "invalid-id",
  "invalid-namespace",
  "invalid-xml",
  "not-authorized",
  "not-well-formed",
  "policy-violation",
  "remote-connection-failed",
  "reset",
  "resource-constraint",
  "restricted-xml",
  "see-other-host",
  "system-shutdown",
  "undefined-condition",
  "unsupported-encoding",
  "unsupported-feature",
  "unsupported-stanza-type",
  "unsupported-version",
]);
export function buildStreamOpen(options = {}) {
  const attrs = {
    xmlns: options.xmlns ?? NS.CLIENT,
    "xmlns:stream": NS.STREAM,
    version: options.version ?? "1.0",
  };
  if (options.to) attrs.to = options.to;
  if (options.from) attrs.from = options.from;
  if (options.id) attrs.id = options.id;
  if (options.lang) attrs["xml:lang"] = options.lang;
  const parts = Object.entries(attrs).map(([k, v]) => k + '="' + v + '"');
  return "<stream:stream " + parts.join(" ") + ">";
}
export function buildStreamClose() {
  return "</stream:stream>";
}
export function buildStreamFeatures(features = []) {
  return el("stream:features", {}, features);
}
export function parseStreamFeatures(element) {
  if (!element || element.name !== "stream:features") {
    return null;
  }
  const mechanisms = [];
  const sasl = element.child("mechanisms", NS.SASL);
  if (sasl) {
    for (const mechanism of sasl.childrenNamed("mechanism")) {
      mechanisms.push(mechanism.textContent());
    }
  }
  return {
    mechanisms,
    bind: element.child("bind", NS.BIND) !== null,
    session: element.child("session", NS.SESSION) !== null,
    starttls: element.child("starttls", NS.TLS) !== null,
    starttlsRequired: (() => {
      const tls = element.child("starttls", NS.TLS);
      return tls !== null && tls.child("required") !== null;
    })(),
    sm: element.child("sm", NS.SM) !== null,
    csi: element.child("csi", NS.CSI) !== null,
    rosterVersioning: element.child("ver", "urn:xmpp:features:rosterver") !== null,
    children: element.children.map((child) => ({ name: child.name, xmlns: child.xmlns })),
    element,
  };
}
export function buildMechanismsFeature(mechanisms) {
  return el("mechanisms", { xmlns: NS.SASL },
    mechanisms.map((name) => el("mechanism", {}, [], name)));
}
export function buildBindFeature() {
  return el("bind", { xmlns: NS.BIND });
}
export function buildSessionFeature(optional = true) {
  return el("session", { xmlns: NS.SESSION }, optional ? [el("optional")] : []);
}
export function buildStartTlsFeature(required = false) {
  return el("starttls", { xmlns: NS.TLS }, required ? [el("required")] : []);
}
export function buildSmFeature() {
  return el("sm", { xmlns: NS.SM });
}
export function buildCsiFeature() {
  return el("csi", { xmlns: NS.CSI });
}
export function buildStreamError(condition, options = {}) {
  if (!STREAM_ERRORS.includes(condition)) {
    throw new Error("unknown stream error " + condition);
  }
  const children = [el(condition, { xmlns: NS.STREAMS })];
  if (options.text) {
    children.push(el("text", { xmlns: NS.STREAMS, "xml:lang": options.lang ?? "en" }, [], options.text));
  }
  if (options.seeOtherHost) {
    children.push(el("see-other-host", { xmlns: NS.STREAMS }, [], options.seeOtherHost));
  }
  return el("stream:error", {}, children);
}
export function parseStreamError(element) {
  if (!element || element.name !== "stream:error") {
    return null;
  }
  let condition = "undefined-condition";
  for (const child of element.children) {
    if (STREAM_ERRORS.includes(child.name)) {
      condition = child.name;
    }
  }
  return {
    condition,
    text: element.childText("text"),
    seeOtherHost: element.childText("see-other-host"),
    element,
  };
}
export class XmppStreamParser {
  constructor(options = {}) {
    this.parser = new XmlPullParser({ streamName: "stream:stream", maxDepth: options.maxDepth ?? 64 });
    this.onElement = options.onElement ?? null;
    this.onStreamOpen = options.onStreamOpen ?? null;
    this.onStreamClose = options.onStreamClose ?? null;
    this.onError = options.onError ?? null;
    this.streamOpen = false;
    this.streamAttrs = null;
    this.elementsSeen = 0;
    this.bytesSeen = 0;
  }
  push(chunk) {
    const text = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
    this.bytesSeen += text.length;
    let events;
    try {
      events = this.parser.push(text);
    } catch (error) {
      if (this.onError) {
        this.onError(error);
      }
      throw error;
    }
    const elements = [];
    for (const event of events) {
      if (event.kind === "stream-open") {
        this.streamOpen = true;
        this.streamAttrs = { ...event.element.attrs };
        if (this.onStreamOpen) {
          this.onStreamOpen(event.element);
        }
      } else if (event.kind === "stream-close") {
        this.streamOpen = false;
        if (this.onStreamClose) {
          this.onStreamClose(event.element);
        }
      } else if (event.kind === "element") {
        this.elementsSeen += 1;
        elements.push(event.element);
        if (this.onElement) {
          this.onElement(event.element);
        }
      }
    }
    return elements;
  }
  reset() {
    this.parser = new XmlPullParser({ streamName: "stream:stream" });
    this.streamOpen = false;
    this.streamAttrs = null;
  }
  get bufferedBytes() {
    return this.parser.bufferedBytes;
  }
}
export class MemoryTransport {
  constructor(name = "transport") {
    this.name = name;
    this.peer = null;
    this.onData = null;
    this.onClose = null;
    this.closed = false;
    this.sentChunks = [];
    this.receivedChunks = [];
    this.bytesSent = 0;
    this.bytesReceived = 0;
  }
  connectPeer(peer) {
    this.peer = peer;
    peer.peer = this;
    return this;
  }
  send(data) {
    if (this.closed) {
      throw new Error("transport " + this.name + " is closed");
    }
    const text = String(data);
    this.sentChunks.push(text);
    this.bytesSent += text.length;
    if (this.peer && !this.peer.closed) {
      this.peer.receive(text);
    }
  }
  receive(text) {
    this.receivedChunks.push(text);
    this.bytesReceived += text.length;
    if (this.onData) {
      this.onData(text);
    }
  }
  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.onClose) {
      this.onClose();
    }
    if (this.peer && !this.peer.closed && this.peer.onClose) {
      this.peer.onClose();
    }
  }
  sentText() {
    return this.sentChunks.join("");
  }
  receivedText() {
    return this.receivedChunks.join("");
  }
}
export function createTransportPair() {
  const a = new MemoryTransport("a");
  const b = new MemoryTransport("b");
  a.connectPeer(b);
  return [a, b];
}
export class QueuedTransport {
  constructor(inner) {
    this.inner = inner;
    this.queue = [];
    this.flushing = false;
    this.onData = null;
    this.onClose = null;
    inner.onData = (data) => {
      if (this.onData) this.onData(data);
    };
    inner.onClose = () => {
      if (this.onClose) this.onClose();
    };
  }
  send(data) {
    this.queue.push(String(data));
    this.flush();
  }
  flush() {
    if (this.flushing) {
      return;
    }
    this.flushing = true;
    try {
      while (this.queue.length > 0) {
        const next = this.queue.shift();
        this.inner.send(next);
      }
    } finally {
      this.flushing = false;
    }
  }
  close() {
    this.inner.close();
  }
  get pending() {
    return this.queue.length;
  }
}
export function chunkString(text, size) {
  const chunks = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks;
}
export class ChunkedTransport {
  constructor(inner, chunkSize = 7) {
    this.inner = inner;
    this.chunkSize = chunkSize;
    this.onData = null;
    this.onClose = null;
    inner.onData = (data) => {
      if (this.onData) this.onData(data);
    };
    inner.onClose = () => {
      if (this.onClose) this.onClose();
    };
  }
  send(data) {
    for (const chunk of chunkString(String(data), this.chunkSize)) {
      this.inner.send(chunk);
    }
  }
  close() {
    this.inner.close();
  }
}
export class StreamManagement {
  constructor(options = {}) {
    this.outbound = [];
    this.inboundCount = 0;
    this.outboundCount = 0;
    this.ackedCount = 0;
    this.maxUnacked = options.maxUnacked ?? 100;
    this.id = options.id ?? null;
    this.enabled = false;
  }
  enable(id) {
    this.enabled = true;
    this.id = id ?? this.id;
    return this;
  }
  track(xml) {
    this.outboundCount += 1;
    const entry = { seq: this.outboundCount, xml: String(xml), acked: false };
    this.outbound.push(entry);
    if (this.outbound.length > this.maxUnacked) {
      this.outbound.splice(0, this.outbound.length - this.maxUnacked);
    }
    return entry;
  }
  noteInbound() {
    this.inboundCount += 1;
    return this.inboundCount;
  }
  buildAckRequest() {
    return el("r", { xmlns: NS.SM });
  }
  buildAck() {
    return el("a", { xmlns: NS.SM, h: String(this.inboundCount) });
  }
  handleAck(h) {
    const handled = Number.parseInt(h, 10);
    if (Number.isNaN(handled)) {
      throw new XmlError("invalid SM ack count");
    }
    const newlyAcked = [];
    for (const entry of this.outbound) {
      if (entry.seq <= handled && !entry.acked) {
        entry.acked = true;
        newlyAcked.push(entry);
      }
    }
    this.ackedCount = Math.max(this.ackedCount, handled);
    this.outbound = this.outbound.filter((entry) => !entry.acked);
    return newlyAcked;
  }
  unacked() {
    return [...this.outbound];
  }
  buildEnable(options = {}) {
    const attrs = { xmlns: NS.SM };
    if (options.resume) attrs.resume = "true";
    if (options.max) attrs.max = String(options.max);
    return el("enable", attrs);
  }
  buildResume(prevId, h) {
    return el("resume", { xmlns: NS.SM, previd: prevId, h: String(h) });
  }
  parseEnabled(element) {
    return {
      id: element.getAttr("id"),
      resume: element.getAttr("resume") === "true" || element.getAttr("resume") === "1",
      max: element.getAttr("max") ? Number.parseInt(element.getAttr("max"), 10) : null,
    };
  }
  parseResumed(element) {
    return {
      prevId: element.getAttr("previd"),
      h: Number.parseInt(element.getAttr("h", "0"), 10),
    };
  }
}
