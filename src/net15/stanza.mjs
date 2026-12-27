import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
import { Jid } from "./jid.mjs";
import { buildErrorElement, parseStanzaError } from "./errors.mjs";
let idCounter = 0;
export function nextStanzaId(prefix = "paw") {
  idCounter += 1;
  const random = Math.random().toString(36).slice(2, 8);
  return prefix + "-" + idCounter.toString(36) + "-" + random;
}
export function resetStanzaIdCounter(value = 0) {
  idCounter = value;
}
export const MESSAGE_TYPES = Object.freeze(["chat", "groupchat", "headline", "normal", "error"]);
export const PRESENCE_TYPES = Object.freeze([
  "subscribe",
  "subscribed",
  "unsubscribe",
  "unsubscribed",
  "probe",
  "unavailable",
  "error",
]);
export const IQ_TYPES = Object.freeze(["get", "set", "result", "error"]);
export const SHOW_VALUES = Object.freeze(["chat", "away", "xa", "dnd"]);
export const CHAT_STATES = Object.freeze(["active", "composing", "paused", "inactive", "gone"]);
function baseAttrs(options) {
  const attrs = {};
  if (options.to) attrs.to = String(options.to);
  if (options.from) attrs.from = String(options.from);
  if (options.id !== null && options.id !== undefined) attrs.id = String(options.id);
  if (options.type) attrs.type = String(options.type);
  if (options.lang) attrs["xml:lang"] = String(options.lang);
  return attrs;
}
export function buildMessage(options = {}) {
  const type = options.type ?? "chat";
  if (!MESSAGE_TYPES.includes(type)) {
    throw new Error("invalid message type " + type);
  }
  const attrs = baseAttrs({ ...options, type, id: options.id ?? nextStanzaId("msg") });
  const children = [];
  if (options.subject) {
    children.push(el("subject", {}, [], options.subject));
  }
  if (options.body !== null && options.body !== undefined) {
    children.push(el("body", {}, [], options.body));
  }
  if (options.thread) {
    const threadAttrs = {};
    if (options.parentThread) threadAttrs.parent = options.parentThread;
    children.push(el("thread", threadAttrs, [], options.thread));
  }
  if (options.chatState) {
    if (!CHAT_STATES.includes(options.chatState)) {
      throw new Error("invalid chat state " + options.chatState);
    }
    children.push(el(options.chatState, { xmlns: NS.CHATSTATES }));
  }
  if (options.requestReceipt) {
    children.push(el("request", { xmlns: NS.RECEIPTS }));
  }
  if (options.receiptFor) {
    children.push(el("received", { xmlns: NS.RECEIPTS, id: options.receiptFor }));
  }
  if (options.marker) {
    children.push(el(options.marker.kind, { xmlns: NS.MARKERS, id: options.marker.id }));
  }
  if (options.markable) {
    children.push(el("markable", { xmlns: NS.MARKERS }));
  }
  if (options.originId) {
    children.push(el("origin-id", { xmlns: NS.STABLE_ID, id: options.originId }));
  }
  if (options.stanzaId) {
    children.push(el("stanza-id", {
      xmlns: NS.STABLE_ID,
      id: options.stanzaId.id,
      by: options.stanzaId.by,
    }));
  }
  if (options.replaceId) {
    children.push(el("replace", { xmlns: NS.MESSAGE_CORRECT, id: options.replaceId }));
  }
  if (options.replyTo) {
    children.push(el("reply", { xmlns: NS.REPLY, id: options.replyTo.id, to: options.replyTo.to }));
  }
  if (options.noCopy) {
    children.push(el("no-copy", { xmlns: NS.HINTS }));
  }
  if (options.noStore) {
    children.push(el("no-store", { xmlns: NS.HINTS }));
  }
  if (options.storeHint) {
    children.push(el("store", { xmlns: NS.HINTS }));
  }
  if (options.privateCarbon) {
    children.push(el("private", { xmlns: NS.CARBONS }));
  }
  if (options.delay) {
    children.push(el("delay", {
      xmlns: NS.DELAY,
      stamp: options.delay.stamp,
      from: options.delay.from,
    }, [], options.delay.text ?? ""));
  }
  if (options.oobUrl) {
    children.push(el("x", { xmlns: NS.OOB }, [
      el("url", {}, [], options.oobUrl),
      options.oobDesc ? el("desc", {}, [], options.oobDesc) : null,
    ]));
  }
  for (const extra of options.children ?? []) {
    children.push(extra);
  }
  if (options.error) {
    children.push(buildErrorElement(options.error.condition, options.error));
  }
  return el("message", attrs, children);
}
export function parseMessage(element) {
  if (!element || element.name !== "message") {
    throw new Error("not a message stanza");
  }
  const body = element.child("body");
  const subject = element.child("subject");
  const thread = element.child("thread");
  let chatState = null;
  for (const state of CHAT_STATES) {
    if (element.child(state, NS.CHATSTATES)) {
      chatState = state;
    }
  }
  const receiptRequest = element.child("request", NS.RECEIPTS);
  const receipt = element.child("received", NS.RECEIPTS);
  const originId = element.child("origin-id", NS.STABLE_ID);
  const stanzaId = element.child("stanza-id", NS.STABLE_ID);
  const replace = element.child("replace", NS.MESSAGE_CORRECT);
  const reply = element.child("reply", NS.REPLY);
  const delay = element.child("delay", NS.DELAY);
  const oob = element.child("x", NS.OOB);
  let marker = null;
  for (const kind of ["received", "displayed", "acknowledged"]) {
    const found = element.child(kind, NS.MARKERS);
    if (found) {
      marker = { kind, id: found.getAttr("id") };
    }
  }
  return {
    kind: "message",
    id: element.getAttr("id"),
    to: element.getAttr("to"),
    from: element.getAttr("from"),
    type: element.getAttr("type", "normal"),
    lang: element.getAttr("xml:lang"),
    body: body ? body.textContent() : null,
    subject: subject ? subject.textContent() : null,
    thread: thread ? thread.textContent() : null,
    parentThread: thread ? thread.getAttr("parent") : null,
    chatState,
    requestReceipt: receiptRequest !== null,
    receiptFor: receipt ? receipt.getAttr("id") : null,
    marker,
    markable: element.child("markable", NS.MARKERS) !== null,
    originId: originId ? originId.getAttr("id") : null,
    stanzaId: stanzaId ? { id: stanzaId.getAttr("id"), by: stanzaId.getAttr("by") } : null,
    replaceId: replace ? replace.getAttr("id") : null,
    replyTo: reply ? { id: reply.getAttr("id"), to: reply.getAttr("to") } : null,
    noCopy: element.child("no-copy", NS.HINTS) !== null,
    noStore: element.child("no-store", NS.HINTS) !== null,
    privateCarbon: element.child("private", NS.CARBONS) !== null,
    delay: delay ? { stamp: delay.getAttr("stamp"), from: delay.getAttr("from") } : null,
    oobUrl: oob ? oob.childText("url") : null,
    error: parseStanzaError(element),
    element,
  };
}
export function buildPresence(options = {}) {
  const attrs = baseAttrs({ ...options, id: options.id ?? nextStanzaId("pres") });
  if (options.type && !PRESENCE_TYPES.includes(options.type)) {
    throw new Error("invalid presence type " + options.type);
  }
  const children = [];
  if (options.show) {
    if (!SHOW_VALUES.includes(options.show)) {
      throw new Error("invalid show value " + options.show);
    }
    children.push(el("show", {}, [], options.show));
  }
  if (options.status) {
    children.push(el("status", {}, [], options.status));
  }
  if (options.priority !== null && options.priority !== undefined) {
    const priority = Math.trunc(options.priority);
    if (priority < -128 || priority > 127) {
      throw new Error("priority out of range " + priority);
    }
    children.push(el("priority", {}, [], String(priority)));
  }
  if (options.caps) {
    children.push(el("c", {
      xmlns: NS.CAPS,
      hash: options.caps.hash ?? "sha-1",
      node: options.caps.node,
      ver: options.caps.ver,
    }));
  }
  if (options.nick) {
    children.push(el("nick", { xmlns: NS.NICK }, [], options.nick));
  }
  if (options.avatarHash) {
    children.push(el("x", { xmlns: "vcard-temp:x:update" }, [
      el("photo", {}, [], options.avatarHash),
    ]));
  }
  if (options.delay) {
    children.push(el("delay", { xmlns: NS.DELAY, stamp: options.delay.stamp, from: options.delay.from }));
  }
  for (const extra of options.children ?? []) {
    children.push(extra);
  }
  if (options.error) {
    children.push(buildErrorElement(options.error.condition, options.error));
  }
  return el("presence", attrs, children);
}
export function parsePresence(element) {
  if (!element || element.name !== "presence") {
    throw new Error("not a presence stanza");
  }
  const caps = element.child("c", NS.CAPS);
  const priorityText = element.childText("priority");
  let priority = 0;
  if (priorityText !== null) {
    priority = Number.parseInt(priorityText, 10);
    if (Number.isNaN(priority)) {
      priority = 0;
    }
  }
  return {
    kind: "presence",
    id: element.getAttr("id"),
    to: element.getAttr("to"),
    from: element.getAttr("from"),
    type: element.getAttr("type"),
    available: element.getAttr("type") === null,
    show: element.childText("show"),
    status: element.childText("status"),
    priority,
    caps: caps ? {
      hash: caps.getAttr("hash"),
      node: caps.getAttr("node"),
      ver: caps.getAttr("ver"),
    } : null,
    nick: (() => {
      const nick = element.child("nick", NS.NICK);
      return nick ? nick.textContent() : null;
    })(),
    error: parseStanzaError(element),
    element,
  };
}
export function buildIq(options = {}) {
  const type = options.type ?? "get";
  if (!IQ_TYPES.includes(type)) {
    throw new Error("invalid iq type " + type);
  }
  const attrs = baseAttrs({ ...options, type, id: options.id ?? nextStanzaId("iq") });
  const children = [];
  for (const extra of options.children ?? []) {
    children.push(extra);
  }
  if (options.payload) {
    children.push(options.payload);
  }
  if (options.error) {
    children.push(buildErrorElement(options.error.condition, options.error));
  }
  return el("iq", attrs, children);
}
export function parseIq(element) {
  if (!element || element.name !== "iq") {
    throw new Error("not an iq stanza");
  }
  const payload = element.children.find((child) => child.name !== "error") ?? null;
  return {
    kind: "iq",
    id: element.getAttr("id"),
    to: element.getAttr("to"),
    from: element.getAttr("from"),
    type: element.getAttr("type"),
    payload,
    payloadName: payload ? payload.name : null,
    payloadXmlns: payload ? payload.xmlns : null,
    error: parseStanzaError(element),
    element,
  };
}
export function iqResult(request, payload = null, options = {}) {
  const children = payload ? [payload] : [];
  return buildIq({
    type: "result",
    id: request.getAttr("id"),
    to: request.getAttr("from"),
    from: options.from ?? request.getAttr("to"),
    children,
  });
}
export function iqError(request, condition, options = {}) {
  const children = [];
  const payload = request.children.find((child) => child.name !== "error");
  if (payload && options.includePayload !== false) {
    children.push(payload.clone());
  }
  return buildIq({
    type: "error",
    id: request.getAttr("id"),
    to: request.getAttr("from"),
    from: options.from ?? request.getAttr("to"),
    children,
    error: { condition, ...options },
  });
}
export function stanzaKind(element) {
  if (!element) return null;
  if (element.name === "message") return "message";
  if (element.name === "presence") return "presence";
  if (element.name === "iq") return "iq";
  return null;
}
export function isStanza(element) {
  return stanzaKind(element) !== null;
}
export function parseStanza(element) {
  const kind = stanzaKind(element);
  if (kind === "message") return parseMessage(element);
  if (kind === "presence") return parsePresence(element);
  if (kind === "iq") return parseIq(element);
  return null;
}
export function validateStanza(element, options = {}) {
  const problems = [];
  if (!isStanza(element)) {
    problems.push("root element is not a stanza");
    return problems;
  }
  const to = element.getAttr("to");
  const from = element.getAttr("from");
  if (to !== null && Jid.tryParse(to) === null) {
    problems.push("invalid to JID");
  }
  if (from !== null && Jid.tryParse(from) === null) {
    problems.push("invalid from JID");
  }
  if (element.name === "iq") {
    const type = element.getAttr("type");
    if (!IQ_TYPES.includes(type)) {
      problems.push("iq type missing or invalid");
    }
    if (!element.getAttr("id")) {
      problems.push("iq id missing");
    }
    const payloads = element.children.filter((child) => child.name !== "error");
    if (payloads.length > 1) {
      problems.push("iq has more than one payload");
    }
    if ((type === "get" || type === "set") && payloads.length === 0) {
      problems.push("iq get/set without payload");
    }
  }
  if (element.name === "message") {
    const type = element.getAttr("type", "normal");
    if (!MESSAGE_TYPES.includes(type)) {
      problems.push("message type invalid");
    }
  }
  if (element.name === "presence") {
    const type = element.getAttr("type");
    if (type !== null && !PRESENCE_TYPES.includes(type)) {
      problems.push("presence type invalid");
    }
    const show = element.childText("show");
    if (show !== null && !SHOW_VALUES.includes(show)) {
      problems.push("show value invalid");
    }
  }
  if (options.requireTo && !to) {
    problems.push("to is required");
  }
  if (options.requireFrom && !from) {
    problems.push("from is required");
  }
  if (options.requireId && !element.getAttr("id")) {
    problems.push("id is required");
  }
  return problems;
}
export function swapFromTo(element) {
  const copy = element.clone();
  const from = copy.getAttr("from");
  const to = copy.getAttr("to");
  if (to) copy.setAttr("from", to); else copy.removeAttr("from");
  if (from) copy.setAttr("to", from); else copy.removeAttr("to");
  return copy;
}
export function buildPing(to, options = {}) {
  return buildIq({ type: "get", to, id: options.id, children: [el("ping", { xmlns: NS.PING })] });
}
export function buildVersionQuery(to, options = {}) {
  return buildIq({ type: "get", to, id: options.id, children: [el("query", { xmlns: NS.VERSION })] });
}
export function buildVersionResult(request, info) {
  const children = [el("name", {}, [], info.name ?? "TempleOS-paw")];
  if (info.version) children.push(el("version", {}, [], info.version));
  if (info.os) children.push(el("os", {}, [], info.os));
  return iqResult(request, el("query", { xmlns: NS.VERSION }, children));
}
export function parseVersionResult(element) {
  const iq = parseIq(element);
  if (!iq.payload) return null;
  return {
    name: iq.payload.childText("name"),
    version: iq.payload.childText("version"),
    os: iq.payload.childText("os"),
  };
}
export function buildTimeQuery(to, options = {}) {
  return buildIq({ type: "get", to, id: options.id, children: [el("time", { xmlns: NS.TIME })] });
}
export function buildTimeResult(request, date = new Date(), tzo = "+00:00") {
  return iqResult(request, el("time", { xmlns: NS.TIME }, [
    el("tzo", {}, [], tzo),
    el("utc", {}, [], date.toISOString()),
  ]));
}
export function parseTimeResult(element) {
  const iq = parseIq(element);
  if (!iq.payload) return null;
  return {
    tzo: iq.payload.childText("tzo"),
    utc: iq.payload.childText("utc"),
  };
}
export function buildLastQuery(to, options = {}) {
  return buildIq({ type: "get", to, id: options.id, children: [el("query", { xmlns: NS.LAST })] });
}
export function buildChatStateMessage(to, state, options = {}) {
  return buildMessage({ to, type: options.type ?? "chat", chatState: state, thread: options.thread, id: options.id });
}
export function buildReceiptMessage(to, receiptFor, options = {}) {
  return buildMessage({ to, type: options.type ?? "chat", receiptFor, id: options.id, noCopy: true, noStore: true });
}
export function buildMarkerMessage(to, kind, markerId, options = {}) {
  return buildMessage({
    to,
    type: options.type ?? "chat",
    marker: { kind, id: markerId },
    id: options.id,
    noCopy: true,
    noStore: true,
  });
}
export function isErrorStanza(element) {
  if (!element) return false;
  if (element.getAttr("type") === "error") return true;
  return element.child("error") !== null;
}
export function stanzaSummary(element) {
  const kind = stanzaKind(element) ?? element.name;
  const from = element.getAttr("from") ?? "-";
  const to = element.getAttr("to") ?? "-";
  const type = element.getAttr("type") ?? "-";
  const id = element.getAttr("id") ?? "-";
  return kind + " type=" + type + " from=" + from + " to=" + to + " id=" + id;
}
