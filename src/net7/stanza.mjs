import { el, XmlElement } from "./xml.mjs";
import { parseJid } from "./jid.mjs";
export const NS = Object.freeze({
  client: "jabber:client",
  server: "jabber:server",
  stream: "http://etherx.jabber.org/streams",
  tls: "urn:ietf:params:xml:ns:xmpp-tls",
  sasl: "urn:ietf:params:xml:ns:xmpp-sasl",
  bind: "urn:ietf:params:xml:ns:xmpp-bind",
  session: "urn:ietf:params:xml:ns:xmpp-session",
  stanzas: "urn:ietf:params:xml:ns:xmpp-stanzas",
  roster: "jabber:iq:roster",
  discoInfo: "http://jabber.org/protocol/disco#info",
  discoItems: "http://jabber.org/protocol/disco#items",
  caps: "http://jabber.org/protocol/caps",
  muc: "http://jabber.org/protocol/muc",
  mucUser: "http://jabber.org/protocol/muc#user",
  mucAdmin: "http://jabber.org/protocol/muc#admin",
  mucOwner: "http://jabber.org/protocol/muc#owner",
  mucUnique: "http://jabber.org/protocol/muc#unique",
  carbons: "urn:xmpp:carbons:2",
  mam: "urn:xmpp:mam:2",
  forward: "urn:xmpp:forward:0",
  delay: "urn:xmpp:delay",
  rsm: "http://jabber.org/protocol/rsm",
  data: "jabber:x:data",
  ping: "urn:xmpp:ping",
  last: "jabber:iq:last",
  version: "jabber:iq:version",
  time: "urn:xmpp:time",
  vcard: "vcard-temp",
  pubsub: "http://jabber.org/protocol/pubsub",
  pubsubEvent: "http://jabber.org/protocol/pubsub#event",
  pubsubOwner: "http://jabber.org/protocol/pubsub#owner",
  upload: "urn:xmpp:http:upload:0",
  omemo: "eu.siacs.conversations.axolotl",
  chatStates: "http://jabber.org/protocol/chatstates",
  receipts: "urn:xmpp:receipts",
  markers: "urn:xmpp:chat-markers:0",
  hints: "urn:xmpp:hints",
  sid: "urn:xmpp:sid:0",
  stanzaId: "urn:xmpp:sid:0",
  oob: "jabber:x:oob",
  register: "jabber:iq:register",
  private: "jabber:iq:private",
  bookmarks: "storage:bookmarks",
  avatarData: "urn:xmpp:avatar:data",
  avatarMeta: "urn:xmpp:avatar:metadata",
});
let stanzaCounter = 0;
export function nextStanzaId(prefix = "s") {
  stanzaCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${stanzaCounter.toString(36)}`;
}
function baseAttrs(options) {
  const attrs = {};
  if (options.to) attrs.to = parseJid(options.to).full;
  if (options.from) attrs.from = parseJid(options.from).full;
  if (options.id) attrs.id = options.id;
  if (options.type) attrs.type = options.type;
  if (options.lang) attrs["xml:lang"] = options.lang;
  return attrs;
}
export function makeMessage(options = {}) {
  const attrs = baseAttrs({ type: "chat", ...options });
  const children = [];
  if (options.subject) children.push(el("subject", {}, options.subject));
  if (options.body !== undefined && options.body !== null) {
    children.push(el("body", {}, String(options.body)));
  }
  if (options.thread) children.push(el("thread", {}, options.thread));
  if (options.chatState) children.push(el(options.chatState, { xmlns: NS.chatStates }));
  if (options.requestReceipt) children.push(el("request", { xmlns: NS.receipts }));
  if (options.receiptId) children.push(el("received", { xmlns: NS.receipts, id: options.receiptId }));
  if (options.markable) children.push(el("markable", { xmlns: NS.markers }));
  if (options.displayedId) children.push(el("displayed", { xmlns: NS.markers, id: options.displayedId }));
  if (options.originId) children.push(el("origin-id", { xmlns: NS.sid, id: options.originId }));
  if (options.oobUrl) {
    children.push(el("x", { xmlns: NS.oob }, [el("url", {}, options.oobUrl)]));
  }
  for (const child of options.children ?? []) children.push(child);
  return el("message", attrs, children);
}
export function makePresence(options = {}) {
  const attrs = baseAttrs(options);
  const children = [];
  if (options.show) children.push(el("show", {}, options.show));
  if (options.status) children.push(el("status", {}, options.status));
  if (options.priority !== undefined) children.push(el("priority", {}, String(options.priority)));
  if (options.caps) children.push(options.caps);
  for (const child of options.children ?? []) children.push(child);
  return el("presence", attrs, children);
}
export function makeIq(options = {}) {
  const attrs = baseAttrs({ type: "get", id: nextStanzaId("iq"), ...options });
  const children = [];
  if (options.payload) children.push(options.payload);
  for (const child of options.children ?? []) children.push(child);
  return el("iq", attrs, children);
}
export function iqResult(request, payload = null, from = undefined) {
  const options = { type: "result", id: request.getAttr("id") };
  if (request.getAttr("from")) options.to = request.getAttr("from");
  if (from) options.from = from;
  else if (request.getAttr("to")) options.from = request.getAttr("to");
  if (payload) options.payload = payload;
  return makeIq(options);
}
export function iqError(request, errorName, errorType = "cancel", text = "") {
  const options = { type: "error", id: request.getAttr("id") };
  if (request.getAttr("from")) options.to = request.getAttr("from");
  if (request.getAttr("to")) options.from = request.getAttr("to");
  const payload = request.elementChildren()[0]?.clone();
  const children = [];
  if (payload) children.push(payload);
  children.push(makeStanzaError(errorName, errorType, text));
  return el("iq", baseAttrs(options), children);
}
export function makeStanzaError(name, type = "cancel", text = "") {
  const children = [el(name, { xmlns: NS.stanzas })];
  if (text) children.push(el("text", { xmlns: NS.stanzas }, text));
  return el("error", { type }, children);
}
export function messageError(original, name, type = "cancel", text = "") {
  const copy = original.clone();
  copy.setAttr("type", "error");
  const from = original.getAttr("from");
  const to = original.getAttr("to");
  if (from) copy.setAttr("to", from);
  if (to) copy.setAttr("from", to);
  copy.append(makeStanzaError(name, type, text));
  return copy;
}
export function stanzaKind(element) {
  if (!(element instanceof XmlElement)) return "unknown";
  if (["message", "presence", "iq"].includes(element.local)) return element.local;
  return element.local;
}
export function parseMessage(element) {
  return {
    id: element.getAttr("id") ?? "",
    from: element.getAttr("from") ?? "",
    to: element.getAttr("to") ?? "",
    type: element.getAttr("type") ?? "normal",
    body: element.child("body")?.text ?? "",
    subject: element.child("subject")?.text ?? "",
    thread: element.child("thread")?.text ?? "",
    chatState: chatStateOf(element),
    receiptRequest: Boolean(element.child("request", NS.receipts)),
    receiptId: element.child("received", NS.receipts)?.getAttr("id") ?? "",
    displayedId: element.child("displayed", NS.markers)?.getAttr("id") ?? "",
    originId: element.child("origin-id", NS.sid)?.getAttr("id") ?? "",
    stanzaId: element.child("stanza-id", NS.sid)?.getAttr("id") ?? "",
    delay: parseDelay(element),
    error: parseStanzaError(element),
    element,
  };
}
export function chatStateOf(element) {
  for (const state of ["active", "composing", "paused", "inactive", "gone"]) {
    if (element.child(state, NS.chatStates)) return state;
  }
  return "";
}
export function parsePresence(element) {
  const priorityText = element.child("priority")?.text;
  return {
    id: element.getAttr("id") ?? "",
    from: element.getAttr("from") ?? "",
    to: element.getAttr("to") ?? "",
    type: element.getAttr("type") ?? "available",
    show: element.child("show")?.text ?? "",
    status: element.child("status")?.text ?? "",
    priority: priorityText === undefined ? 0 : Number.parseInt(priorityText, 10) || 0,
    caps: parseCaps(element),
    error: parseStanzaError(element),
    element,
  };
}
export function parseCaps(element) {
  const caps = element.child("c", NS.caps);
  if (!caps) return null;
  return {
    hash: caps.getAttr("hash") ?? "",
    node: caps.getAttr("node") ?? "",
    ver: caps.getAttr("ver") ?? "",
    ext: caps.getAttr("ext") ?? "",
  };
}
export function parseIq(element) {
  const payload = element.elementChildren().find((child) => child.local !== "error") ?? null;
  return {
    id: element.getAttr("id") ?? "",
    from: element.getAttr("from") ?? "",
    to: element.getAttr("to") ?? "",
    type: element.getAttr("type") ?? "",
    payload,
    payloadNs: payload?.getAttr("xmlns") ?? payload?.ns ?? "",
    payloadName: payload?.local ?? "",
    error: parseStanzaError(element),
    element,
  };
}
export function parseStanzaError(element) {
  const error = element.child("error");
  if (!error) return null;
  const condition = error.elementChildren().find((child) => child.local !== "text");
  return {
    type: error.getAttr("type") ?? "",
    condition: condition?.local ?? "",
    text: error.child("text")?.text ?? "",
    code: error.getAttr("code") ?? "",
  };
}
export function makeDelay(stamp, from = "", text = "") {
  const attrs = { xmlns: NS.delay, stamp: toXmppDateTime(stamp) };
  if (from) attrs.from = from;
  return el("delay", attrs, text);
}
export function parseDelay(element) {
  const delay = element.child("delay", NS.delay);
  if (!delay) return null;
  return {
    stamp: delay.getAttr("stamp") ?? "",
    from: delay.getAttr("from") ?? "",
    text: delay.text,
    date: parseXmppDateTime(delay.getAttr("stamp") ?? ""),
  };
}
export function toXmppDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}
export function parseXmppDateTime(text) {
  if (!text) return null;
  const normalized = text.replace(/Z$/, "+00:00");
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}
export function forwardedStanza(inner, delayStamp = null, delayFrom = "") {
  const children = [];
  if (delayStamp) children.push(makeDelay(delayStamp, delayFrom));
  children.push(inner.clone ? inner.clone() : inner);
  return el("forwarded", { xmlns: NS.forward }, children);
}
export function unwrapForwarded(element) {
  const forwarded = element.child("forwarded", NS.forward) ?? element;
  const inner = forwarded.elementChildren().find((child) => child.local !== "delay");
  return { inner: inner ?? null, delay: parseDelay(forwarded) };
}
export function dataForm(type, fields = [], title = "", instructions = "") {
  const children = [];
  if (title) children.push(el("title", {}, title));
  if (instructions) children.push(el("instructions", {}, instructions));
  for (const field of fields) children.push(dataField(field));
  return el("x", { xmlns: NS.data, type }, children);
}
export function dataField(field) {
  const attrs = {};
  if (field.var) attrs.var = field.var;
  if (field.type) attrs.type = field.type;
  if (field.label) attrs.label = field.label;
  const children = [];
  const values = field.values ?? (field.value !== undefined ? [field.value] : []);
  for (const value of values) children.push(el("value", {}, String(value)));
  if (field.required) children.push(el("required"));
  for (const option of field.options ?? []) {
    children.push(el("option", option.label ? { label: option.label } : {}, [el("value", {}, option.value)]));
  }
  return el("field", attrs, children);
}
export function parseDataForm(form) {
  const fields = new Map();
  if (!form) return fields;
  for (const field of form.childrenNamed("field")) {
    const name = field.getAttr("var") ?? "";
    const values = field.childrenNamed("value").map((value) => value.text);
    fields.set(name, {
      type: field.getAttr("type") ?? "text-single",
      label: field.getAttr("label") ?? "",
      values,
      value: values[0] ?? "",
      required: Boolean(field.child("required")),
    });
  }
  return fields;
}
export function rsmElement(options = {}) {
  const children = [];
  if (options.max !== undefined) children.push(el("max", {}, String(options.max)));
  if (options.after) children.push(el("after", {}, options.after));
  if (options.before !== undefined) children.push(el("before", {}, options.before));
  if (options.index !== undefined) children.push(el("index", {}, String(options.index)));
  if (options.first) children.push(el("first", options.firstIndex !== undefined ? { index: String(options.firstIndex) } : {}, options.first));
  if (options.last) children.push(el("last", {}, options.last));
  if (options.count !== undefined) children.push(el("count", {}, String(options.count)));
  return el("set", { xmlns: NS.rsm }, children);
}
export function parseRsm(element) {
  const set = element?.child?.("set", NS.rsm) ?? (element?.local === "set" ? element : null);
  if (!set) return {};
  const number = (name) => {
    const text = set.child(name)?.text;
    return text === undefined || text === "" ? undefined : Number.parseInt(text, 10);
  };
  return {
    max: number("max"),
    after: set.child("after")?.text ?? "",
    before: set.child("before") ? set.child("before").text : undefined,
    index: number("index"),
    first: set.child("first")?.text ?? "",
    firstIndex: set.child("first")?.getAttr("index") ? Number.parseInt(set.child("first").getAttr("index"), 10) : undefined,
    last: set.child("last")?.text ?? "",
    count: number("count"),
  };
}
