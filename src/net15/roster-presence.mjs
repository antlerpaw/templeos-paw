import { createHash } from "node:crypto";
import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
import { Jid, bareJid } from "./jid.mjs";
import { buildIq, buildPresence, parsePresence } from "./stanza.mjs";
export const SUBSCRIPTIONS = Object.freeze(["none", "to", "from", "both", "remove"]);
export class RosterItem {
  constructor(options) {
    this.jid = bareJid(options.jid);
    this.name = options.name ?? null;
    this.subscription = options.subscription ?? "none";
    this.ask = options.ask ?? null;
    this.groups = [...(options.groups ?? [])];
    this.approved = options.approved ?? false;
    if (!SUBSCRIPTIONS.includes(this.subscription)) {
      throw new Error("invalid subscription " + this.subscription);
    }
  }
  toElement() {
    const attrs = { jid: this.jid, subscription: this.subscription };
    if (this.name) attrs.name = this.name;
    if (this.ask) attrs.ask = this.ask;
    if (this.approved) attrs.approved = "true";
    const children = this.groups.map((group) => el("group", {}, [], group));
    return el("item", attrs, children);
  }
  static fromElement(element) {
    return new RosterItem({
      jid: element.getAttr("jid"),
      name: element.getAttr("name"),
      subscription: element.getAttr("subscription", "none"),
      ask: element.getAttr("ask"),
      approved: element.getAttr("approved") === "true",
      groups: element.childrenNamed("group").map((group) => group.textContent()),
    });
  }
  clone() {
    return new RosterItem({
      jid: this.jid,
      name: this.name,
      subscription: this.subscription,
      ask: this.ask,
      groups: [...this.groups],
      approved: this.approved,
    });
  }
  get canSeePresence() {
    return this.subscription === "to" || this.subscription === "both";
  }
  get canSeeMyPresence() {
    return this.subscription === "from" || this.subscription === "both";
  }
  get pendingOut() {
    return this.ask === "subscribe";
  }
  toJSON() {
    return {
      jid: this.jid,
      name: this.name,
      subscription: this.subscription,
      ask: this.ask,
      groups: [...this.groups],
      approved: this.approved,
    };
  }
}
export function nextSubscription(current, event) {
  const table = {
    "none:subscribe-sent": "none",
    "none:subscribe-received-approved": "from",
    "none:subscribed-received": "to",
    "to:subscribe-received-approved": "both",
    "from:subscribed-received": "both",
    "both:unsubscribe-sent": "from",
    "both:unsubscribed-received": "to",
    "to:unsubscribe-sent": "none",
    "from:unsubscribed-received": "none",
    "to:unsubscribed-received": "none",
    "from:unsubscribe-sent": "none",
  };
  const key = current + ":" + event;
  return table[key] ?? current;
}
export class Roster {
  constructor(owner = null) {
    this.owner = owner ? bareJid(owner) : null;
    this.items = new Map();
    this.version = 0;
    this.pendingIn = new Set();
  }
  get size() {
    return this.items.size;
  }
  has(jid) {
    return this.items.has(bareJid(jid));
  }
  get(jid) {
    return this.items.get(bareJid(jid)) ?? null;
  }
  set(item) {
    const rosterItem = item instanceof RosterItem ? item : new RosterItem(item);
    this.items.set(rosterItem.jid, rosterItem);
    this.version += 1;
    return rosterItem;
  }
  add(jid, options = {}) {
    const existing = this.get(jid);
    if (existing) {
      if (options.name !== undefined) existing.name = options.name;
      if (options.groups !== undefined) existing.groups = [...options.groups];
      this.version += 1;
      return existing;
    }
    return this.set({ jid, ...options });
  }
  remove(jid) {
    const bare = bareJid(jid);
    const existed = this.items.delete(bare);
    this.pendingIn.delete(bare);
    if (existed) {
      this.version += 1;
    }
    return existed;
  }
  list() {
    return [...this.items.values()].sort((a, b) => (a.jid < b.jid ? -1 : 1));
  }
  byGroup(group) {
    return this.list().filter((item) => item.groups.includes(group));
  }
  groups() {
    const names = new Set();
    for (const item of this.items.values()) {
      for (const group of item.groups) {
        names.add(group);
      }
    }
    return [...names].sort();
  }
  renameGroup(oldName, newName) {
    let changed = 0;
    for (const item of this.items.values()) {
      const index = item.groups.indexOf(oldName);
      if (index !== -1) {
        item.groups[index] = newName;
        changed += 1;
      }
    }
    if (changed > 0) {
      this.version += 1;
    }
    return changed;
  }
  removeGroup(name) {
    let changed = 0;
    for (const item of this.items.values()) {
      const before = item.groups.length;
      item.groups = item.groups.filter((group) => group !== name);
      if (item.groups.length !== before) {
        changed += 1;
      }
    }
    if (changed > 0) {
      this.version += 1;
    }
    return changed;
  }
  subscribers() {
    return this.list().filter((item) => item.canSeeMyPresence);
  }
  subscriptions() {
    return this.list().filter((item) => item.canSeePresence);
  }
  pendingOut() {
    return this.list().filter((item) => item.pendingOut);
  }
  applyPresenceSubscription(presence) {
    const parsed = presence && presence.kind === "presence" ? presence : parsePresence(presence);
    const from = bareJid(parsed.from);
    let item = this.get(from);
    if (!item) {
      item = this.set({ jid: from, subscription: "none" });
    }
    if (parsed.type === "subscribe") {
      this.pendingIn.add(from);
      return { item, action: "pending-in" };
    }
    if (parsed.type === "subscribed") {
      item.subscription = nextSubscription(item.subscription, "subscribed-received");
      item.ask = null;
      this.version += 1;
      return { item, action: "subscribed" };
    }
    if (parsed.type === "unsubscribe") {
      item.subscription = nextSubscription(item.subscription, "unsubscribed-received");
      this.pendingIn.delete(from);
      this.version += 1;
      return { item, action: "unsubscribed" };
    }
    if (parsed.type === "unsubscribed") {
      item.subscription = nextSubscription(item.subscription, "unsubscribed-received");
      item.ask = null;
      this.version += 1;
      return { item, action: "unsubscribed" };
    }
    return { item, action: "none" };
  }
  approveSubscription(jid) {
    const bare = bareJid(jid);
    let item = this.get(bare);
    if (!item) {
      item = this.set({ jid: bare, subscription: "none" });
    }
    item.subscription = nextSubscription(item.subscription, "subscribe-received-approved");
    item.approved = true;
    this.pendingIn.delete(bare);
    this.version += 1;
    return item;
  }
  denySubscription(jid) {
    const bare = bareJid(jid);
    this.pendingIn.delete(bare);
    const item = this.get(bare);
    if (item && item.subscription === "none" && !item.ask) {
      this.remove(bare);
    }
    return item;
  }
  requestSubscription(jid) {
    let item = this.get(jid);
    if (!item) {
      item = this.set({ jid, subscription: "none" });
    }
    if (!item.canSeePresence) {
      item.ask = "subscribe";
    }
    this.version += 1;
    return item;
  }
  cancelSubscription(jid) {
    const item = this.get(jid);
    if (!item) {
      return null;
    }
    item.subscription = nextSubscription(item.subscription, "unsubscribe-sent");
    item.ask = null;
    this.version += 1;
    return item;
  }
  versionHash() {
    const canonical = this.list().map((item) => {
      const groups = [...item.groups].sort().join(",");
      return item.jid + "|" + (item.name ?? "") + "|" + item.subscription + "|" + groups;
    }).join("\n");
    return createHash("sha1").update(canonical).digest("base64");
  }
  toQueryElement(options = {}) {
    const attrs = { xmlns: NS.ROSTER };
    if (options.withVersion) {
      attrs.ver = this.versionHash();
    }
    return el("query", attrs, this.list().map((item) => item.toElement()));
  }
  applyQueryElement(query) {
    const changes = [];
    for (const itemElement of query.childrenNamed("item")) {
      const item = RosterItem.fromElement(itemElement);
      if (item.subscription === "remove") {
        this.remove(item.jid);
        changes.push({ jid: item.jid, removed: true });
      } else {
        this.set(item);
        changes.push({ jid: item.jid, removed: false, item });
      }
    }
    return changes;
  }
  replaceFromQuery(query) {
    this.items.clear();
    return this.applyQueryElement(query);
  }
  toJSON() {
    return {
      owner: this.owner,
      version: this.version,
      items: this.list().map((item) => item.toJSON()),
      pendingIn: [...this.pendingIn],
    };
  }
  static fromJSON(data) {
    const roster = new Roster(data.owner);
    for (const item of data.items ?? []) {
      roster.set(item);
    }
    roster.pendingIn = new Set(data.pendingIn ?? []);
    roster.version = data.version ?? roster.version;
    return roster;
  }
}
export function buildRosterGet(options = {}) {
  const attrs = { xmlns: NS.ROSTER };
  if (options.ver) attrs.ver = options.ver;
  return buildIq({ type: "get", id: options.id, children: [el("query", attrs)] });
}
export function buildRosterSet(item, options = {}) {
  const rosterItem = item instanceof RosterItem ? item : new RosterItem(item);
  return buildIq({
    type: "set",
    id: options.id,
    children: [el("query", { xmlns: NS.ROSTER }, [rosterItem.toElement()])],
  });
}
export function buildRosterRemove(jid, options = {}) {
  const item = new RosterItem({ jid, subscription: "remove" });
  return buildRosterSet(item, options);
}
export function buildSubscribe(to, options = {}) {
  return buildPresence({ to, type: "subscribe", status: options.status, id: options.id, nick: options.nick });
}
export function buildSubscribed(to, options = {}) {
  return buildPresence({ to, type: "subscribed", id: options.id });
}
export function buildUnsubscribe(to, options = {}) {
  return buildPresence({ to, type: "unsubscribe", id: options.id });
}
export function buildUnsubscribed(to, options = {}) {
  return buildPresence({ to, type: "unsubscribed", id: options.id });
}
export function buildProbe(to, options = {}) {
  return buildPresence({ to, type: "probe", id: options.id, from: options.from });
}
export class PresenceTracker {
  constructor() {
    this.byBare = new Map();
  }
  update(presence) {
    const parsed = presence && presence.kind === "presence" ? presence : parsePresence(presence);
    if (!parsed.from) {
      return null;
    }
    const full = Jid.parse(parsed.from);
    const bare = full.bare;
    if (!this.byBare.has(bare)) {
      this.byBare.set(bare, new Map());
    }
    const resources = this.byBare.get(bare);
    const resource = full.resource ?? "";
    if (parsed.type === "unavailable" || parsed.type === "error") {
      resources.delete(resource);
      if (resources.size === 0) {
        this.byBare.delete(bare);
      }
      return { bare, resource, available: false, presence: parsed };
    }
    if (parsed.type !== null) {
      return { bare, resource, available: this.isAvailable(bare), presence: parsed, subscription: true };
    }
    resources.set(resource, {
      jid: full.full,
      resource,
      show: parsed.show,
      status: parsed.status,
      priority: parsed.priority,
      caps: parsed.caps,
      nick: parsed.nick,
      updatedAt: Date.now(),
      presence: parsed,
    });
    return { bare, resource, available: true, presence: parsed };
  }
  isAvailable(jid) {
    const resources = this.byBare.get(bareJid(jid));
    return resources !== undefined && resources.size > 0;
  }
  resourcesFor(jid) {
    const resources = this.byBare.get(bareJid(jid));
    if (!resources) {
      return [];
    }
    return [...resources.values()].sort((a, b) => b.priority - a.priority);
  }
  bestResource(jid) {
    const resources = this.resourcesFor(jid).filter((entry) => entry.priority >= 0);
    return resources.length > 0 ? resources[0] : null;
  }
  routableJid(jid) {
    const parsed = Jid.parse(jid);
    if (parsed.isFull) {
      return parsed.full;
    }
    const best = this.bestResource(parsed.bare);
    return best ? best.jid : parsed.bare;
  }
  showFor(jid) {
    const best = this.bestResource(jid);
    return best ? best.show : null;
  }
  statusFor(jid) {
    const best = this.bestResource(jid);
    return best ? best.status : null;
  }
  availableJids() {
    return [...this.byBare.keys()].sort();
  }
  clear(jid) {
    if (jid) {
      this.byBare.delete(bareJid(jid));
    } else {
      this.byBare.clear();
    }
  }
  summary() {
    const out = [];
    for (const bare of this.availableJids()) {
      const best = this.bestResource(bare);
      out.push({
        jid: bare,
        resources: this.resourcesFor(bare).length,
        show: best ? best.show : null,
        status: best ? best.status : null,
        priority: best ? best.priority : null,
      });
    }
    return out;
  }
}
export function presenceRank(show) {
  const ranks = { chat: 5, null: 4, away: 3, xa: 2, dnd: 1 };
  return ranks[show ?? "null"] ?? 0;
}
export function comparePresence(a, b) {
  if (a.priority !== b.priority) {
    return b.priority - a.priority;
  }
  return presenceRank(b.show) - presenceRank(a.show);
}
export function buildDirectedPresence(to, options = {}) {
  return buildPresence({ ...options, to });
}
export function buildUnavailable(options = {}) {
  return buildPresence({ ...options, type: "unavailable" });
}
