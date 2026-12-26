import { el } from "./xml.mjs";
import { NS, makeIq, makeMessage, parseDataForm, dataForm, forwardedStanza, unwrapForwarded } from "./stanza.mjs";
import { bareJid, parseJid } from "./jid.mjs";
import { bytesToBase64, sha1, utf8 } from "./crypto.mjs";
export const SUBSCRIPTIONS = ["none", "to", "from", "both", "remove"];
export class RosterItem {
  constructor(jid, options = {}) {
    this.jid = bareJid(jid);
    this.name = options.name ?? "";
    this.subscription = options.subscription ?? "none";
    this.groups = [...new Set(options.groups ?? [])];
    this.ask = options.ask ?? "";
    this.approved = options.approved ?? false;
    this.version = options.version ?? 0;
  }
  toElement() {
    const attrs = { jid: this.jid, subscription: this.subscription };
    if (this.name) attrs.name = this.name;
    if (this.ask) attrs.ask = this.ask;
    if (this.approved) attrs.approved = "true";
    const children = this.groups.map((group) => el("group", {}, group));
    return el("item", attrs, children);
  }
  static fromElement(element) {
    return new RosterItem(element.getAttr("jid"), {
      name: element.getAttr("name") ?? "",
      subscription: element.getAttr("subscription") ?? "none",
      ask: element.getAttr("ask") ?? "",
      approved: element.getAttr("approved") === "true",
      groups: element.childrenNamed("group").map((group) => group.text),
    });
  }
  clone() {
    return new RosterItem(this.jid, {
      name: this.name,
      subscription: this.subscription,
      groups: [...this.groups],
      ask: this.ask,
      approved: this.approved,
      version: this.version,
    });
  }
}
export class Roster {
  constructor(ownerBareJid) {
    this.owner = bareJid(ownerBareJid);
    this.items = new Map();
    this.version = 0;
  }
  get(jid) {
    return this.items.get(bareJid(jid)) ?? null;
  }
  has(jid) {
    return this.items.has(bareJid(jid));
  }
  set(jid, options = {}) {
    const bare = bareJid(jid);
    const existing = this.items.get(bare);
    const item = existing ?? new RosterItem(bare);
    if (options.name !== undefined) item.name = options.name;
    if (options.groups !== undefined) item.groups = [...new Set(options.groups)];
    if (options.subscription !== undefined) {
      if (!SUBSCRIPTIONS.includes(options.subscription)) throw new Error("bad subscription");
      item.subscription = options.subscription;
    }
    if (options.ask !== undefined) item.ask = options.ask;
    if (options.approved !== undefined) item.approved = options.approved;
    this.version += 1;
    item.version = this.version;
    this.items.set(bare, item);
    return item;
  }
  remove(jid) {
    const bare = bareJid(jid);
    const existed = this.items.delete(bare);
    if (existed) this.version += 1;
    return existed;
  }
  list() {
    return [...this.items.values()].sort((a, b) => (a.jid < b.jid ? -1 : 1));
  }
  groups() {
    const names = new Set();
    for (const item of this.items.values()) for (const group of item.groups) names.add(group);
    return [...names].sort();
  }
  inGroup(group) {
    return this.list().filter((item) => item.groups.includes(group));
  }
  toQueryElement() {
    const attrs = { xmlns: NS.roster, ver: String(this.version) };
    return el("query", attrs, this.list().map((item) => item.toElement()));
  }
  static fromQueryElement(owner, query) {
    const roster = new Roster(owner);
    roster.version = Number.parseInt(query.getAttr("ver") ?? "0", 10) || 0;
    for (const itemEl of query.childrenNamed("item")) {
      const item = RosterItem.fromElement(itemEl);
      roster.items.set(item.jid, item);
    }
    return roster;
  }
  applyPush(query) {
    const changed = [];
    for (const itemEl of query.childrenNamed("item")) {
      const incoming = RosterItem.fromElement(itemEl);
      if (incoming.subscription === "remove") {
        this.remove(incoming.jid);
      } else {
        this.items.set(incoming.jid, incoming);
        this.version += 1;
      }
      changed.push(incoming);
    }
    return changed;
  }
}
export function rosterGetIq(id = undefined) {
  return makeIq({ type: "get", id, payload: el("query", { xmlns: NS.roster }) });
}
export function rosterSetIq(item, id = undefined) {
  const rosterItem = item instanceof RosterItem ? item : new RosterItem(item.jid, item);
  return makeIq({
    type: "set",
    id,
    payload: el("query", { xmlns: NS.roster }, [rosterItem.toElement()]),
  });
}
export class PresenceSubscriptionFsm {
  constructor(subscription = "none") {
    this.subscription = subscription;
    this.pendingOut = false;
    this.pendingIn = false;
  }
  get canSeeTheirPresence() {
    return this.subscription === "to" || this.subscription === "both";
  }
  get theyCanSeeMyPresence() {
    return this.subscription === "from" || this.subscription === "both";
  }
  sendSubscribe() {
    if (this.canSeeTheirPresence) return this.snapshot();
    this.pendingOut = true;
    return this.snapshot();
  }
  receiveSubscribe() {
    if (this.theyCanSeeMyPresence) return this.snapshot();
    this.pendingIn = true;
    return this.snapshot();
  }
  sendSubscribed() {
    this.pendingIn = false;
    this.subscription = this.subscription === "to" || this.subscription === "both" ? "both" : "from";
    return this.snapshot();
  }
  receiveSubscribed() {
    this.pendingOut = false;
    this.subscription = this.subscription === "from" || this.subscription === "both" ? "both" : "to";
    return this.snapshot();
  }
  sendUnsubscribe() {
    this.pendingOut = false;
    if (this.subscription === "to") this.subscription = "none";
    else if (this.subscription === "both") this.subscription = "from";
    return this.snapshot();
  }
  receiveUnsubscribe() {
    if (this.subscription === "from") this.subscription = "none";
    else if (this.subscription === "both") this.subscription = "to";
    return this.snapshot();
  }
  sendUnsubscribed() {
    this.pendingIn = false;
    if (this.subscription === "from") this.subscription = "none";
    else if (this.subscription === "both") this.subscription = "to";
    return this.snapshot();
  }
  receiveUnsubscribed() {
    this.pendingOut = false;
    if (this.subscription === "to") this.subscription = "none";
    else if (this.subscription === "both") this.subscription = "from";
    return this.snapshot();
  }
  remove() {
    this.subscription = "none";
    this.pendingIn = false;
    this.pendingOut = false;
    return this.snapshot();
  }
  snapshot() {
    return {
      subscription: this.subscription,
      pendingOut: this.pendingOut,
      pendingIn: this.pendingIn,
      ask: this.pendingOut ? "subscribe" : "",
    };
  }
  static fromRosterItem(item) {
    const fsm = new PresenceSubscriptionFsm(item?.subscription ?? "none");
    fsm.pendingOut = item?.ask === "subscribe";
    return fsm;
  }
}
export class DiscoInfo {
  constructor(options = {}) {
    this.identities = options.identities ?? [];
    this.features = [...new Set(options.features ?? [])];
    this.forms = options.forms ?? [];
    this.node = options.node ?? "";
  }
  addIdentity(category, type, name = "", lang = "") {
    const attrs = { category, type };
    if (name) attrs.name = name;
    if (lang) attrs["xml:lang"] = lang;
    this.identities.push(attrs);
    return this;
  }
  addFeature(feature) {
    if (!this.features.includes(feature)) this.features.push(feature);
    return this;
  }
  hasFeature(feature) {
    return this.features.includes(feature);
  }
  toElement() {
    const attrs = { xmlns: NS.discoInfo };
    if (this.node) attrs.node = this.node;
    const children = [];
    for (const identity of this.identities) children.push(el("identity", identity));
    for (const feature of [...this.features].sort()) children.push(el("feature", { var: feature }));
    for (const form of this.forms) children.push(form);
    return el("query", attrs, children);
  }
  static fromElement(query) {
    const info = new DiscoInfo({ node: query.getAttr("node") ?? "" });
    for (const identity of query.childrenNamed("identity")) {
      info.identities.push({
        category: identity.getAttr("category") ?? "",
        type: identity.getAttr("type") ?? "",
        name: identity.getAttr("name") ?? "",
        "xml:lang": identity.getAttr("xml:lang") ?? "",
      });
    }
    info.features = query.childrenNamed("feature").map((feature) => feature.getAttr("var"));
    info.forms = query.childrenNamed("x");
    return info;
  }
}
export function discoInfoIq(to, node = "", id = undefined) {
  const attrs = { xmlns: NS.discoInfo };
  if (node) attrs.node = node;
  return makeIq({ type: "get", to, id, payload: el("query", attrs) });
}
export function discoItemsIq(to, node = "", id = undefined) {
  const attrs = { xmlns: NS.discoItems };
  if (node) attrs.node = node;
  return makeIq({ type: "get", to, id, payload: el("query", attrs) });
}
export function discoItemsElement(items, node = "") {
  const attrs = { xmlns: NS.discoItems };
  if (node) attrs.node = node;
  const children = items.map((item) => {
    const itemAttrs = { jid: item.jid };
    if (item.node) itemAttrs.node = item.node;
    if (item.name) itemAttrs.name = item.name;
    return el("item", itemAttrs);
  });
  return el("query", attrs, children);
}
export function parseDiscoItems(query) {
  return query.childrenNamed("item").map((item) => ({
    jid: item.getAttr("jid") ?? "",
    node: item.getAttr("node") ?? "",
    name: item.getAttr("name") ?? "",
  }));
}
export function capsHashString(info) {
  let s = "";
  const identities = [...info.identities].sort((a, b) => {
    const left = `${a.category}/${a.type}/${a["xml:lang"] ?? ""}/${a.name ?? ""}`;
    const right = `${b.category}/${b.type}/${b["xml:lang"] ?? ""}/${b.name ?? ""}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  for (const identity of identities) {
    s += `${identity.category}/${identity.type}/${identity["xml:lang"] ?? ""}/${identity.name ?? ""}<`;
  }
  for (const feature of [...info.features].sort()) s += `${feature}<`;
  const forms = [...(info.forms ?? [])].sort((a, b) => {
    const left = parseDataForm(a).get("FORM_TYPE")?.value ?? "";
    const right = parseDataForm(b).get("FORM_TYPE")?.value ?? "";
    return left < right ? -1 : 1;
  });
  for (const form of forms) {
    const fields = parseDataForm(form);
    const formType = fields.get("FORM_TYPE")?.value ?? "";
    if (!formType) continue;
    s += `${formType}<`;
    const names = [...fields.keys()].filter((name) => name !== "FORM_TYPE").sort();
    for (const name of names) {
      s += `${name}<`;
      for (const value of [...fields.get(name).values].sort()) s += `${value}<`;
    }
  }
  return s;
}
export function capsVer(info) {
  return bytesToBase64(sha1(utf8(capsHashString(info))));
}
export function capsElement(node, info) {
  return el("c", { xmlns: NS.caps, hash: "sha-1", node, ver: capsVer(info) });
}
export function defaultClientDisco(name = "net7") {
  const info = new DiscoInfo();
  info.addIdentity("client", "pc", name);
  for (const feature of [
    NS.discoInfo, NS.discoItems, NS.caps, NS.carbons, NS.mam, NS.ping,
    NS.chatStates, NS.receipts, NS.markers, NS.muc, NS.pubsub, NS.upload,
    NS.omemo, NS.vcard, NS.last, NS.version, NS.time,
  ]) info.addFeature(feature);
  return info;
}
export function carbonsEnableIq(id = undefined) {
  return makeIq({ type: "set", id, payload: el("enable", { xmlns: NS.carbons }) });
}
export function carbonsDisableIq(id = undefined) {
  return makeIq({ type: "set", id, payload: el("disable", { xmlns: NS.carbons }) });
}
export function wrapCarbon(innerMessage, direction, carbonFrom) {
  const carbon = el(direction, { xmlns: NS.carbons }, [forwardedStanza(innerMessage)]);
  return makeMessage({
    from: carbonFrom,
    to: carbonFrom,
    type: "chat",
    children: [carbon, el("private", { xmlns: NS.carbons })],
  });
}
export function unwrapCarbon(message) {
  for (const direction of ["sent", "received"]) {
    const carbon = message.child(direction, NS.carbons);
    if (carbon) {
      const { inner } = unwrapForwarded(carbon);
      return { direction, inner };
    }
  }
  return null;
}
export function isCarbon(message) {
  return Boolean(message.child("sent", NS.carbons) || message.child("received", NS.carbons));
}
export function pingIq(to, id = undefined) {
  return makeIq({ type: "get", to, id, payload: el("ping", { xmlns: NS.ping }) });
}
export function lastActivityIq(to, id = undefined) {
  return makeIq({ type: "get", to, id, payload: el("query", { xmlns: NS.last }) });
}
export function lastActivityElement(seconds, status = "") {
  return el("query", { xmlns: NS.last, seconds: String(Math.max(0, Math.floor(seconds))) }, status);
}
export function parseLastActivity(query) {
  return {
    seconds: Number.parseInt(query.getAttr("seconds") ?? "0", 10) || 0,
    status: query.text,
  };
}
export function versionIq(to, id = undefined) {
  return makeIq({ type: "get", to, id, payload: el("query", { xmlns: NS.version }) });
}
export function versionElement(name, version, os = "") {
  const children = [el("name", {}, name), el("version", {}, version)];
  if (os) children.push(el("os", {}, os));
  return el("query", { xmlns: NS.version }, children);
}
export function parseVersion(query) {
  return {
    name: query.child("name")?.text ?? "",
    version: query.child("version")?.text ?? "",
    os: query.child("os")?.text ?? "",
  };
}
export function entityTimeIq(to, id = undefined) {
  return makeIq({ type: "get", to, id, payload: el("time", { xmlns: NS.time }) });
}
export function entityTimeElement(date = new Date(), tzo = "+00:00") {
  return el("time", { xmlns: NS.time }, [
    el("tzo", {}, tzo),
    el("utc", {}, date.toISOString().replace(/\.\d{3}Z$/, "Z")),
  ]);
}
export class VCard {
  constructor(fields = {}) {
    this.fn = fields.fn ?? "";
    this.nickname = fields.nickname ?? "";
    this.url = fields.url ?? "";
    this.bday = fields.bday ?? "";
    this.email = fields.email ?? "";
    this.jabberId = fields.jabberId ?? "";
    this.desc = fields.desc ?? "";
    this.photoType = fields.photoType ?? "";
    this.photoBinval = fields.photoBinval ?? "";
    this.orgName = fields.orgName ?? "";
    this.title = fields.title ?? "";
    this.role = fields.role ?? "";
  }
  toElement() {
    const children = [];
    const add = (name, value) => {
      if (value) children.push(el(name, {}, value));
    };
    add("FN", this.fn);
    add("NICKNAME", this.nickname);
    add("URL", this.url);
    add("BDAY", this.bday);
    if (this.email) {
      children.push(el("EMAIL", {}, [el("INTERNET"), el("USERID", {}, this.email)]));
    }
    add("JABBERID", this.jabberId);
    add("DESC", this.desc);
    add("TITLE", this.title);
    add("ROLE", this.role);
    if (this.orgName) children.push(el("ORG", {}, [el("ORGNAME", {}, this.orgName)]));
    if (this.photoBinval) {
      children.push(el("PHOTO", {}, [
        el("TYPE", {}, this.photoType || "image/png"),
        el("BINVAL", {}, this.photoBinval),
      ]));
    }
    return el("vCard", { xmlns: NS.vcard }, children);
  }
  static fromElement(element) {
    const text = (name) => element.child(name)?.text ?? "";
    return new VCard({
      fn: text("FN"),
      nickname: text("NICKNAME"),
      url: text("URL"),
      bday: text("BDAY"),
      email: element.child("EMAIL")?.child("USERID")?.text ?? "",
      jabberId: text("JABBERID"),
      desc: text("DESC"),
      title: text("TITLE"),
      role: text("ROLE"),
      orgName: element.child("ORG")?.child("ORGNAME")?.text ?? "",
      photoType: element.child("PHOTO")?.child("TYPE")?.text ?? "",
      photoBinval: element.child("PHOTO")?.child("BINVAL")?.text ?? "",
    });
  }
}
export function vcardGetIq(to, id = undefined) {
  return makeIq({ type: "get", to, id, payload: el("vCard", { xmlns: NS.vcard }) });
}
export function vcardSetIq(card, id = undefined) {
  return makeIq({ type: "set", id, payload: card.toElement() });
}
export class PubSubNode {
  constructor(id, options = {}) {
    this.id = id;
    this.title = options.title ?? id;
    this.owner = options.owner ? bareJid(options.owner) : "";
    this.accessModel = options.accessModel ?? "open";
    this.publishModel = options.publishModel ?? "publishers";
    this.maxItems = options.maxItems ?? 100;
    this.items = new Map();
    this.subscribers = new Set();
    this.affiliations = new Map();
    if (this.owner) this.affiliations.set(this.owner, "owner");
  }
  subscribe(jid) {
    const bare = bareJid(jid);
    if (this.accessModel === "whitelist" && !this.affiliations.has(bare)) {
      throw new Error("not whitelisted for pubsub node");
    }
    this.subscribers.add(bare);
    if (!this.affiliations.has(bare)) this.affiliations.set(bare, "member");
    return { node: this.id, jid: bare, subscription: "subscribed" };
  }
  unsubscribe(jid) {
    return this.subscribers.delete(bareJid(jid));
  }
  canPublish(jid) {
    const bare = bareJid(jid);
    const affiliation = this.affiliations.get(bare) ?? "none";
    if (affiliation === "outcast") return false;
    if (this.publishModel === "open") return true;
    if (this.publishModel === "subscribers") return this.subscribers.has(bare) || affiliation === "owner";
    return affiliation === "owner" || affiliation === "publisher";
  }
  publish(jid, itemId, payload) {
    if (!this.canPublish(jid)) throw new Error("forbidden pubsub publish");
    const id = itemId || `item-${Date.now().toString(36)}-${this.items.size + 1}`;
    const item = { id, publisher: bareJid(jid), payload, publishedAt: new Date() };
    this.items.set(id, item);
    while (this.items.size > this.maxItems) {
      const oldest = this.items.keys().next().value;
      this.items.delete(oldest);
    }
    return item;
  }
  retract(jid, itemId) {
    const item = this.items.get(itemId);
    if (!item) return false;
    const bare = bareJid(jid);
    if (item.publisher !== bare && this.affiliations.get(bare) !== "owner") {
      throw new Error("forbidden pubsub retract");
    }
    return this.items.delete(itemId);
  }
  listItems(max = 0) {
    const items = [...this.items.values()];
    return max > 0 ? items.slice(-max) : items;
  }
  configForm() {
    return dataForm("form", [
      { var: "FORM_TYPE", type: "hidden", value: "http://jabber.org/protocol/pubsub#node_config" },
      { var: "pubsub#title", value: this.title },
      { var: "pubsub#access_model", type: "list-single", value: this.accessModel },
      { var: "pubsub#publish_model", type: "list-single", value: this.publishModel },
      { var: "pubsub#max_items", value: String(this.maxItems) },
    ]);
  }
  applyConfig(form) {
    const fields = parseDataForm(form);
    if (fields.has("pubsub#title")) this.title = fields.get("pubsub#title").value;
    if (fields.has("pubsub#access_model")) this.accessModel = fields.get("pubsub#access_model").value;
    if (fields.has("pubsub#publish_model")) this.publishModel = fields.get("pubsub#publish_model").value;
    if (fields.has("pubsub#max_items")) {
      this.maxItems = Number.parseInt(fields.get("pubsub#max_items").value, 10) || this.maxItems;
    }
    return this;
  }
}
export class PubSubService {
  constructor(domain) {
    this.domain = parseJid(domain).domain;
    this.nodes = new Map();
  }
  createNode(id, owner, options = {}) {
    if (this.nodes.has(id)) throw new Error(`pubsub node ${id} exists`);
    const node = new PubSubNode(id, { ...options, owner });
    this.nodes.set(id, node);
    return node;
  }
  getNode(id) {
    return this.nodes.get(id) ?? null;
  }
  deleteNode(id, requester) {
    const node = this.nodes.get(id);
    if (!node) return false;
    if (node.owner && bareJid(requester) !== node.owner) throw new Error("only owner deletes node");
    return this.nodes.delete(id);
  }
  listNodes() {
    return [...this.nodes.values()].map((node) => ({ jid: this.domain, node: node.id, name: node.title }));
  }
  eventMessage(node, item, from) {
    const itemEl = el("item", { id: item.id }, item.payload ? [item.payload.clone()] : []);
    const event = el("event", { xmlns: NS.pubsubEvent }, [
      el("items", { node: node.id }, [itemEl]),
    ]);
    return makeMessage({ from, type: "headline", children: [event] });
  }
}
export function pubsubPublishIq(to, node, itemId, payload, id = undefined) {
  const item = el("item", itemId ? { id: itemId } : {}, payload ? [payload] : []);
  const publish = el("publish", { node }, [item]);
  return makeIq({ type: "set", to, id, payload: el("pubsub", { xmlns: NS.pubsub }, [publish]) });
}
export function pubsubSubscribeIq(to, node, subscriberJid, id = undefined) {
  const subscribe = el("subscribe", { node, jid: bareJid(subscriberJid) });
  return makeIq({ type: "set", to, id, payload: el("pubsub", { xmlns: NS.pubsub }, [subscribe]) });
}
export function pubsubItemsIq(to, node, max = 0, id = undefined) {
  const attrs = { node };
  if (max) attrs.max_items = String(max);
  return makeIq({ type: "get", to, id, payload: el("pubsub", { xmlns: NS.pubsub }, [el("items", attrs)]) });
}
export function pubsubCreateIq(to, node, id = undefined) {
  return makeIq({
    type: "set",
    to,
    id,
    payload: el("pubsub", { xmlns: NS.pubsub }, [el("create", node ? { node } : {})]),
  });
}
export function uploadSlotRequestIq(to, filename, size, contentType, id = undefined) {
  const request = el("request", {
    xmlns: NS.upload,
    filename,
    size: String(size),
    "content-type": contentType,
  });
  return makeIq({ type: "get", to, id, payload: request });
}
export function uploadSlotElement(slot) {
  const putChildren = [];
  for (const [name, value] of Object.entries(slot.putHeaders ?? {})) {
    putChildren.push(el("header", { name }, value));
  }
  return el("slot", { xmlns: NS.upload }, [
    el("put", { url: slot.putUrl }, putChildren),
    el("get", { url: slot.getUrl }),
  ]);
}
export function parseUploadSlot(element) {
  const slot = element.local === "slot" ? element : element.child("slot", NS.upload);
  if (!slot) return null;
  const headers = {};
  for (const header of slot.child("put")?.childrenNamed("header") ?? []) {
    headers[header.getAttr("name")] = header.text;
  }
  return {
    putUrl: slot.child("put")?.getAttr("url") ?? "",
    getUrl: slot.child("get")?.getAttr("url") ?? "",
    putHeaders: headers,
  };
}
export class UploadSlotService {
  constructor(baseUrl = "https://upload.invalid", maxSize = 10485760) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.maxSize = maxSize;
    this.slots = new Map();
    this.counter = 0;
  }
  request(jid, filename, size, contentType) {
    if (!filename || filename.includes("/") || filename.includes("\\")) throw new Error("bad filename");
    if (!Number.isInteger(size) || size < 0) throw new Error("bad upload size");
    if (size > this.maxSize) {
      const error = new Error("file too large");
      error.condition = "not-acceptable";
      error.maxSize = this.maxSize;
      throw error;
    }
    this.counter += 1;
    const token = `${Date.now().toString(36)}-${this.counter.toString(36)}`;
    const slot = {
      token,
      owner: bareJid(jid),
      filename,
      size,
      contentType,
      putUrl: `${this.baseUrl}/put/${token}/${encodeURIComponent(filename)}`,
      getUrl: `${this.baseUrl}/get/${token}/${encodeURIComponent(filename)}`,
      putHeaders: { Authorization: `Bearer ${token}` },
      createdAt: new Date(),
      used: false,
    };
    this.slots.set(token, slot);
    return slot;
  }
}
