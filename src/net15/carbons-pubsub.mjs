import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
import { bareJid } from "./jid.mjs";
import { buildIq, buildMessage, iqResult, parseIq, parseMessage } from "./stanza.mjs";
import { buildForm, buildRsm, formValues, paginateRsm, parseForm, parseRsm, rsmResultElement } from "./forms.mjs";
import { StanzaError } from "./errors.mjs";
export function buildCarbonsEnable(options = {}) {
  return buildIq({ type: "set", id: options.id, children: [el("enable", { xmlns: NS.CARBONS })] });
}
export function buildCarbonsDisable(options = {}) {
  return buildIq({ type: "set", id: options.id, children: [el("disable", { xmlns: NS.CARBONS })] });
}
export function isCarbonsEnable(element) {
  const iq = parseIq(element);
  return iq.payloadName === "enable" && iq.payloadXmlns === NS.CARBONS;
}
export function isCarbonsDisable(element) {
  const iq = parseIq(element);
  return iq.payloadName === "disable" && iq.payloadXmlns === NS.CARBONS;
}
export function shouldCarbonCopy(message) {
  const parsed = message && message.kind === "message" ? message : parseMessage(message);
  if (parsed.privateCarbon) return false;
  if (parsed.noCopy) return false;
  if (parsed.type === "groupchat") return false;
  if (parsed.type === "headline") return false;
  if (parsed.type === "error") return false;
  if (parsed.body) return true;
  if (parsed.chatState) return true;
  if (parsed.receiptFor) return false;
  if (parsed.marker) return true;
  return false;
}
export function wrapCarbon(messageElement, direction, options = {}) {
  if (direction !== "sent" && direction !== "received") {
    throw new Error("carbon direction must be sent or received");
  }
  const forwarded = el("forwarded", { xmlns: NS.FORWARD }, [messageElement.clone()]);
  const wrapper = el(direction, { xmlns: NS.CARBONS }, [forwarded]);
  return buildMessage({
    to: options.to,
    from: options.from,
    type: "normal",
    id: options.id,
    children: [wrapper],
  });
}
export function unwrapCarbon(element) {
  for (const direction of ["sent", "received"]) {
    const wrapper = element.child(direction, NS.CARBONS);
    if (!wrapper) continue;
    const forwarded = wrapper.child("forwarded", NS.FORWARD);
    if (!forwarded) return null;
    const inner = forwarded.children.find((child) => child.name === "message");
    if (!inner) return null;
    return {
      direction,
      message: parseMessage(inner),
      element: inner,
      delay: (() => {
        const delay = forwarded.child("delay", NS.DELAY);
        return delay ? delay.getAttr("stamp") : null;
      })(),
    };
  }
  return null;
}
export function isCarbon(element) {
  return unwrapCarbon(element) !== null;
}
export class CarbonsManager {
  constructor() {
    this.enabledResources = new Map();
  }
  enable(fullJid) {
    const bare = bareJid(fullJid);
    if (!this.enabledResources.has(bare)) {
      this.enabledResources.set(bare, new Set());
    }
    this.enabledResources.get(bare).add(fullJid);
    return true;
  }
  disable(fullJid) {
    const bare = bareJid(fullJid);
    const set = this.enabledResources.get(bare);
    if (!set) return false;
    const removed = set.delete(fullJid);
    if (set.size === 0) {
      this.enabledResources.delete(bare);
    }
    return removed;
  }
  isEnabled(fullJid) {
    const set = this.enabledResources.get(bareJid(fullJid));
    return set !== undefined && set.has(fullJid);
  }
  targetsFor(bare, excludeFull = null) {
    const set = this.enabledResources.get(bareJid(bare));
    if (!set) return [];
    return [...set].filter((full) => full !== excludeFull);
  }
  fanOut(messageElement, direction, ownerBare, excludeFull = null) {
    if (!shouldCarbonCopy(messageElement)) {
      return [];
    }
    return this.targetsFor(ownerBare, excludeFull).map((target) => ({
      to: target,
      element: wrapCarbon(messageElement, direction, { to: target, from: ownerBare }),
    }));
  }
}
export const PUBSUB_ACCESS_MODELS = Object.freeze([
  "open",
  "presence",
  "roster",
  "authorize",
  "whitelist",
]);
export const PUBSUB_AFFILIATIONS = Object.freeze([
  "owner",
  "publisher",
  "publish-only",
  "member",
  "none",
  "outcast",
]);
export const PUBSUB_SUBSCRIPTION_STATES = Object.freeze([
  "none",
  "pending",
  "subscribed",
  "unconfigured",
]);
export class PubSubItem {
  constructor(options) {
    this.id = options.id;
    this.payload = options.payload ?? null;
    this.publisher = options.publisher ?? null;
    this.stamp = options.stamp ?? Date.now();
  }
  toElement() {
    const attrs = { id: this.id };
    if (this.publisher) attrs.publisher = this.publisher;
    const children = this.payload ? [this.payload.clone()] : [];
    return el("item", attrs, children);
  }
  static fromElement(element) {
    return new PubSubItem({
      id: element.getAttr("id"),
      publisher: element.getAttr("publisher"),
      payload: element.children[0] ?? null,
    });
  }
}
export class PubSubNode {
  constructor(options) {
    this.id = options.id;
    this.owner = options.owner ? bareJid(options.owner) : null;
    this.items = [];
    this.subscriptions = new Map();
    this.affiliations = new Map();
    this.config = {
      title: options.title ?? options.id,
      accessModel: options.accessModel ?? "open",
      publishModel: options.publishModel ?? "publishers",
      maxItems: options.maxItems ?? 100,
      persistItems: options.persistItems ?? true,
      notifyRetract: options.notifyRetract ?? true,
      notifyDelete: options.notifyDelete ?? true,
      deliverPayloads: options.deliverPayloads ?? true,
      presenceBasedDelivery: options.presenceBasedDelivery ?? false,
      sendLastPublished: options.sendLastPublished ?? "on_sub",
      type: options.type ?? "",
    };
    if (this.owner) {
      this.affiliations.set(this.owner, "owner");
    }
  }
  affiliationOf(jid) {
    return this.affiliations.get(bareJid(jid)) ?? "none";
  }
  setAffiliation(jid, affiliation) {
    if (!PUBSUB_AFFILIATIONS.includes(affiliation)) {
      throw new Error("invalid pubsub affiliation " + affiliation);
    }
    if (affiliation === "none") {
      this.affiliations.delete(bareJid(jid));
    } else {
      this.affiliations.set(bareJid(jid), affiliation);
    }
    return affiliation;
  }
  canSubscribe(jid, context = {}) {
    const bare = bareJid(jid);
    if (this.affiliationOf(bare) === "outcast") return false;
    const model = this.config.accessModel;
    if (model === "open") return true;
    if (model === "whitelist") return this.affiliationOf(bare) !== "none" || bare === this.owner;
    if (model === "presence") return Boolean(context.hasPresenceSubscription);
    if (model === "roster") return Boolean(context.inRosterGroup);
    if (model === "authorize") return true;
    return false;
  }
  canPublish(jid) {
    const affiliation = this.affiliationOf(jid);
    if (affiliation === "outcast") return false;
    if (this.config.publishModel === "open") return true;
    if (this.config.publishModel === "subscribers") {
      return this.subscriptions.has(bareJid(jid)) || affiliation !== "none";
    }
    return ["owner", "publisher", "publish-only"].includes(affiliation);
  }
  subscribe(jid, options = {}) {
    const bare = bareJid(jid);
    if (!this.canSubscribe(bare, options)) {
      throw new StanzaError("forbidden", { text: "cannot subscribe to node " + this.id });
    }
    const existing = this.subscriptions.get(bare);
    if (existing) {
      return existing;
    }
    const state = this.config.accessModel === "authorize" && bare !== this.owner ? "pending" : "subscribed";
    const subscription = {
      jid: bare,
      subid: options.subid ?? "sub-" + Math.random().toString(36).slice(2, 10),
      state,
      options: options.options ?? {},
    };
    this.subscriptions.set(bare, subscription);
    if (this.affiliationOf(bare) === "none") {
      this.affiliations.set(bare, "member");
    }
    return subscription;
  }
  unsubscribe(jid, subid = null) {
    const bare = bareJid(jid);
    const existing = this.subscriptions.get(bare);
    if (!existing) return false;
    if (subid && existing.subid !== subid) return false;
    this.subscriptions.delete(bare);
    return true;
  }
  approveSubscription(jid) {
    const subscription = this.subscriptions.get(bareJid(jid));
    if (!subscription) return null;
    subscription.state = "subscribed";
    return subscription;
  }
  publish(item, publisher) {
    if (!this.canPublish(publisher)) {
      throw new StanzaError("forbidden", { text: "cannot publish to node " + this.id });
    }
    const pubItem = item instanceof PubSubItem ? item : new PubSubItem({ ...item, publisher: bareJid(publisher) });
    const existingIndex = this.items.findIndex((entry) => entry.id === pubItem.id);
    if (existingIndex !== -1) {
      this.items[existingIndex] = pubItem;
    } else {
      this.items.push(pubItem);
    }
    if (this.config.persistItems && this.items.length > this.config.maxItems) {
      this.items.splice(0, this.items.length - this.config.maxItems);
    }
    if (!this.config.persistItems) {
      this.items = [pubItem];
    }
    return pubItem;
  }
  retract(itemId, requester) {
    const index = this.items.findIndex((entry) => entry.id === itemId);
    if (index === -1) {
      throw new StanzaError("item-not-found", { text: "item not found" });
    }
    const item = this.items[index];
    const affiliation = this.affiliationOf(requester);
    if (affiliation !== "owner" && item.publisher !== bareJid(requester)) {
      throw new StanzaError("forbidden", { text: "cannot retract item" });
    }
    this.items.splice(index, 1);
    return item;
  }
  purge(requester) {
    if (this.affiliationOf(requester) !== "owner") {
      throw new StanzaError("forbidden", { text: "only owner may purge" });
    }
    const count = this.items.length;
    this.items = [];
    return count;
  }
  getItems(options = {}) {
    let items = [...this.items];
    if (options.itemIds) {
      const wanted = new Set(options.itemIds);
      items = items.filter((item) => wanted.has(item.id));
    }
    if (options.maxItems) {
      items = items.slice(-options.maxItems);
    }
    if (options.rsm) {
      const page = paginateRsm(items, options.rsm, (item) => item.id);
      return { items: page.page, page };
    }
    return { items, page: null };
  }
  lastItem() {
    return this.items.length > 0 ? this.items[this.items.length - 1] : null;
  }
  subscribers() {
    return [...this.subscriptions.values()].filter((sub) => sub.state === "subscribed");
  }
  configForm() {
    return buildForm({
      type: "form",
      formType: "http://jabber.org/protocol/pubsub#node_config",
      title: "Node configuration",
      fields: [
        { var: "pubsub#title", type: "text-single", value: this.config.title },
        { var: "pubsub#access_model", type: "list-single", value: this.config.accessModel,
          options: PUBSUB_ACCESS_MODELS.map((value) => ({ value })) },
        { var: "pubsub#publish_model", type: "list-single", value: this.config.publishModel,
          options: [{ value: "publishers" }, { value: "subscribers" }, { value: "open" }] },
        { var: "pubsub#max_items", type: "text-single", value: String(this.config.maxItems) },
        { var: "pubsub#persist_items", type: "boolean", value: this.config.persistItems },
        { var: "pubsub#deliver_payloads", type: "boolean", value: this.config.deliverPayloads },
        { var: "pubsub#notify_retract", type: "boolean", value: this.config.notifyRetract },
        { var: "pubsub#send_last_published_item", type: "list-single", value: this.config.sendLastPublished,
          options: [{ value: "never" }, { value: "on_sub" }, { value: "on_sub_and_presence" }] },
      ],
    });
  }
  applyConfig(formElement) {
    const values = formValues(parseForm(formElement));
    if (values["pubsub#title"]) this.config.title = values["pubsub#title"];
    if (values["pubsub#access_model"]) this.config.accessModel = values["pubsub#access_model"];
    if (values["pubsub#publish_model"]) this.config.publishModel = values["pubsub#publish_model"];
    if (values["pubsub#max_items"]) this.config.maxItems = Number.parseInt(values["pubsub#max_items"], 10);
    if (values["pubsub#persist_items"] !== undefined) this.config.persistItems = Boolean(values["pubsub#persist_items"]);
    if (values["pubsub#deliver_payloads"] !== undefined) this.config.deliverPayloads = Boolean(values["pubsub#deliver_payloads"]);
    if (values["pubsub#notify_retract"] !== undefined) this.config.notifyRetract = Boolean(values["pubsub#notify_retract"]);
    if (values["pubsub#send_last_published_item"]) this.config.sendLastPublished = values["pubsub#send_last_published_item"];
    return this.config;
  }
}
export class PubSubService {
  constructor(domain) {
    this.domain = domain;
    this.nodes = new Map();
  }
  createNode(id, owner, options = {}) {
    if (this.nodes.has(id)) {
      throw new StanzaError("conflict", { text: "node already exists" });
    }
    const node = new PubSubNode({ id, owner, ...options });
    this.nodes.set(id, node);
    return node;
  }
  getNode(id) {
    return this.nodes.get(id) ?? null;
  }
  getOrCreateNode(id, owner, options = {}) {
    return this.getNode(id) ?? this.createNode(id, owner, options);
  }
  deleteNode(id, requester) {
    const node = this.getNode(id);
    if (!node) {
      throw new StanzaError("item-not-found", { text: "node not found" });
    }
    if (node.affiliationOf(requester) !== "owner") {
      throw new StanzaError("forbidden", { text: "only owner may delete node" });
    }
    this.nodes.delete(id);
    return node;
  }
  listNodes() {
    return [...this.nodes.values()];
  }
  subscriptionsFor(jid) {
    const bare = bareJid(jid);
    const out = [];
    for (const node of this.nodes.values()) {
      const subscription = node.subscriptions.get(bare);
      if (subscription) {
        out.push({ node: node.id, ...subscription });
      }
    }
    return out;
  }
  affiliationsFor(jid) {
    const bare = bareJid(jid);
    const out = [];
    for (const node of this.nodes.values()) {
      const affiliation = node.affiliationOf(bare);
      if (affiliation !== "none") {
        out.push({ node: node.id, affiliation });
      }
    }
    return out;
  }
  notificationFor(node, item, options = {}) {
    const eventChildren = [];
    if (options.retracted) {
      eventChildren.push(el("items", { node: node.id }, [el("retract", { id: item.id })]));
    } else {
      const itemElement = node.config.deliverPayloads ? item.toElement()
        : el("item", { id: item.id });
      eventChildren.push(el("items", { node: node.id }, [itemElement]));
    }
    const headers = [];
    if (options.subscriptionId) {
      headers.push(el("header", { name: "SubID" }, [], options.subscriptionId));
    }
    const children = [el("event", { xmlns: NS.PUBSUB_EVENT }, eventChildren)];
    if (headers.length > 0) {
      children.push(el("headers", { xmlns: "http://jabber.org/protocol/shim" }, headers));
    }
    return buildMessage({
      to: options.to,
      from: options.from ?? this.domain,
      type: "headline",
      children,
    });
  }
  notifySubscribers(node, item, deliver, options = {}) {
    let sent = 0;
    for (const subscription of node.subscribers()) {
      if (options.exclude && bareJid(options.exclude) === subscription.jid) {
        continue;
      }
      const message = this.notificationFor(node, item, {
        to: subscription.jid,
        retracted: options.retracted,
        subscriptionId: subscription.subid,
      });
      deliver(subscription.jid, message);
      sent += 1;
    }
    return sent;
  }
}
export function buildPubSubPublish(service, nodeId, item, options = {}) {
  const pubItem = item instanceof PubSubItem ? item : new PubSubItem(item);
  return buildIq({
    type: "set",
    to: service,
    id: options.id,
    children: [el("pubsub", { xmlns: NS.PUBSUB }, [
      el("publish", { node: nodeId }, [pubItem.toElement()]),
    ])],
  });
}
export function buildPubSubSubscribe(service, nodeId, jid, options = {}) {
  return buildIq({
    type: "set",
    to: service,
    id: options.id,
    children: [el("pubsub", { xmlns: NS.PUBSUB }, [
      el("subscribe", { node: nodeId, jid }),
    ])],
  });
}
export function buildPubSubUnsubscribe(service, nodeId, jid, options = {}) {
  const attrs = { node: nodeId, jid };
  if (options.subid) attrs.subid = options.subid;
  return buildIq({
    type: "set",
    to: service,
    id: options.id,
    children: [el("pubsub", { xmlns: NS.PUBSUB }, [el("unsubscribe", attrs)])],
  });
}
export function buildPubSubItemsQuery(service, nodeId, options = {}) {
  const itemsAttrs = { node: nodeId };
  if (options.maxItems) itemsAttrs.max_items = String(options.maxItems);
  const children = [el("items", itemsAttrs,
    (options.itemIds ?? []).map((id) => el("item", { id })))];
  if (options.rsm) {
    children.push(buildRsm(options.rsm));
  }
  return buildIq({
    type: "get",
    to: service,
    id: options.id,
    children: [el("pubsub", { xmlns: NS.PUBSUB }, children)],
  });
}
export function buildPubSubRetract(service, nodeId, itemId, options = {}) {
  const attrs = { node: nodeId };
  if (options.notify) attrs.notify = "true";
  return buildIq({
    type: "set",
    to: service,
    id: options.id,
    children: [el("pubsub", { xmlns: NS.PUBSUB }, [
      el("retract", attrs, [el("item", { id: itemId })]),
    ])],
  });
}
export function buildPubSubCreateNode(service, nodeId, options = {}) {
  const children = [el("create", nodeId ? { node: nodeId } : {})];
  if (options.configForm) {
    children.push(el("configure", {}, [options.configForm]));
  }
  return buildIq({
    type: "set",
    to: service,
    id: options.id,
    children: [el("pubsub", { xmlns: NS.PUBSUB }, children)],
  });
}
export function buildPubSubDeleteNode(service, nodeId, options = {}) {
  return buildIq({
    type: "set",
    to: service,
    id: options.id,
    children: [el("pubsub", { xmlns: NS.PUBSUB_OWNER }, [el("delete", { node: nodeId })])],
  });
}
export function parsePubSubEvent(element) {
  const event = element.child("event", NS.PUBSUB_EVENT);
  if (!event) return null;
  const items = event.child("items");
  if (items) {
    return {
      kind: "items",
      node: items.getAttr("node"),
      items: items.childrenNamed("item").map((item) => PubSubItem.fromElement(item)),
      retracted: items.childrenNamed("retract").map((item) => item.getAttr("id")),
    };
  }
  const deleteElement = event.child("delete");
  if (deleteElement) {
    return { kind: "delete", node: deleteElement.getAttr("node") };
  }
  const purge = event.child("purge");
  if (purge) {
    return { kind: "purge", node: purge.getAttr("node") };
  }
  const subscription = event.child("subscription");
  if (subscription) {
    return {
      kind: "subscription",
      node: subscription.getAttr("node"),
      jid: subscription.getAttr("jid"),
      state: subscription.getAttr("subscription"),
      subid: subscription.getAttr("subid"),
    };
  }
  return { kind: "unknown", element: event };
}
export function parsePubSubIq(element) {
  const iq = parseIq(element);
  if (!iq.payload || iq.payload.name !== "pubsub") {
    return null;
  }
  const action = iq.payload.children[0] ?? null;
  return {
    type: iq.type,
    action: action ? action.name : null,
    node: action ? action.getAttr("node") : null,
    jid: action ? action.getAttr("jid") : null,
    element: action,
    iq,
  };
}
