import { createHash } from "node:crypto";
import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
import { buildIq, iqResult, parseIq } from "./stanza.mjs";
import { buildForm, parseForm } from "./forms.mjs";

export const FEATURE_REGISTRY = Object.freeze([
  Object.freeze({
    key: "DISCO_INFO",
    uri: "http://jabber.org/protocol/disco#info",
    description: "Service Discovery info",
  }),
  Object.freeze({
    key: "DISCO_ITEMS",
    uri: "http://jabber.org/protocol/disco#items",
    description: "Service Discovery items",
  }),
  Object.freeze({
    key: "MUC",
    uri: "http://jabber.org/protocol/muc",
    description: "Multi-User Chat",
  }),
  Object.freeze({
    key: "MAM",
    uri: "urn:xmpp:mam:2",
    description: "Message Archive Management",
  }),
  Object.freeze({
    key: "CARBONS",
    uri: "urn:xmpp:carbons:2",
    description: "Message Carbons",
  }),
  Object.freeze({
    key: "PUBSUB",
    uri: "http://jabber.org/protocol/pubsub",
    description: "Publish-Subscribe",
  }),
  Object.freeze({
    key: "CAPS",
    uri: "http://jabber.org/protocol/caps",
    description: "Entity Capabilities",
  }),
  Object.freeze({
    key: "CHATSTATES",
    uri: "http://jabber.org/protocol/chatstates",
    description: "Chat State Notifications",
  }),
  Object.freeze({
    key: "RECEIPTS",
    uri: "urn:xmpp:receipts",
    description: "Message Delivery Receipts",
  }),
  Object.freeze({
    key: "MARKERS",
    uri: "urn:xmpp:chat-markers:0",
    description: "Chat Markers",
  }),
  Object.freeze({
    key: "HINTS",
    uri: "urn:xmpp:hints",
    description: "Message Processing Hints",
  }),
  Object.freeze({
    key: "PING",
    uri: "urn:xmpp:ping",
    description: "XMPP Ping",
  }),
  Object.freeze({
    key: "VERSION",
    uri: "jabber:iq:version",
    description: "Software Version",
  }),
  Object.freeze({
    key: "TIME",
    uri: "urn:xmpp:time",
    description: "Entity Time",
  }),
  Object.freeze({
    key: "LAST",
    uri: "jabber:iq:last",
    description: "Last Activity",
  }),
  Object.freeze({
    key: "VCARD",
    uri: "vcard-temp",
    description: "vCard-temp",
  }),
  Object.freeze({
    key: "OMEMO",
    uri: "urn:xmpp:omemo:2",
    description: "OMEMO Encryption",
  }),
  Object.freeze({
    key: "ROSTER",
    uri: "jabber:iq:roster",
    description: "Roster management",
  }),
  Object.freeze({
    key: "BLOCKING",
    uri: "urn:xmpp:blocking",
    description: "Blocking Command",
  }),
  Object.freeze({
    key: "BOOKMARKS",
    uri: "urn:xmpp:bookmarks:1",
    description: "Bookmarks",
  }),
  Object.freeze({
    key: "HTTP_UPLOAD",
    uri: "urn:xmpp:http:upload:0",
    description: "HTTP File Upload",
  }),
  Object.freeze({
    key: "MESSAGE_CORRECT",
    uri: "urn:xmpp:message-correct:0",
    description: "Last Message Correction",
  }),
  Object.freeze({
    key: "REACTIONS",
    uri: "urn:xmpp:reactions:0",
    description: "Message Reactions",
  }),
  Object.freeze({
    key: "REPLY",
    uri: "urn:xmpp:reply:0",
    description: "Message Replies",
  }),
  Object.freeze({
    key: "RETRACT",
    uri: "urn:xmpp:message-retract:0",
    description: "Message Retraction",
  }),
  Object.freeze({
    key: "SM",
    uri: "urn:xmpp:sm:3",
    description: "Stream Management",
  }),
  Object.freeze({
    key: "CSI",
    uri: "urn:xmpp:csi:0",
    description: "Client State Indication",
  }),
  Object.freeze({
    key: "PUSH",
    uri: "urn:xmpp:push:0",
    description: "Push Notifications",
  }),
  Object.freeze({
    key: "AVATAR_METADATA",
    uri: "urn:xmpp:avatar:metadata",
    description: "User Avatar metadata",
  }),
  Object.freeze({
    key: "NICK",
    uri: "http://jabber.org/protocol/nick",
    description: "User Nickname",
  }),
  Object.freeze({
    key: "OOB",
    uri: "jabber:x:oob",
    description: "Out of Band Data",
  }),
  Object.freeze({
    key: "DATA",
    uri: "jabber:x:data",
    description: "Data Forms",
  }),
  Object.freeze({
    key: "RSM",
    uri: "http://jabber.org/protocol/rsm",
    description: "Result Set Management",
  }),
  Object.freeze({
    key: "FORWARD",
    uri: "urn:xmpp:forward:0",
    description: "Stanza Forwarding",
  }),
  Object.freeze({
    key: "DELAY",
    uri: "urn:xmpp:delay",
    description: "Delayed Delivery",
  }),
  Object.freeze({
    key: "STABLE_ID",
    uri: "urn:xmpp:sid:0",
    description: "Stable Stanza IDs",
  }),
  Object.freeze({
    key: "SPOILER",
    uri: "urn:xmpp:spoiler:0",
    description: "Spoiler Messages",
  }),
  Object.freeze({
    key: "STYLING",
    uri: "urn:xmpp:styling:0",
    description: "Message Styling",
  }),
  Object.freeze({
    key: "REFERENCE",
    uri: "urn:xmpp:reference:0",
    description: "References",
  }),
  Object.freeze({
    key: "JINGLE",
    uri: "urn:xmpp:jingle:1",
    description: "Jingle",
  }),
  Object.freeze({
    key: "JINGLE_RTP",
    uri: "urn:xmpp:jingle:apps:rtp:1",
    description: "Jingle RTP",
  }),
  Object.freeze({
    key: "IBB",
    uri: "http://jabber.org/protocol/ibb",
    description: "In-Band Bytestreams",
  }),
  Object.freeze({
    key: "SOCKS5",
    uri: "http://jabber.org/protocol/bytestreams",
    description: "SOCKS5 Bytestreams",
  }),
  Object.freeze({
    key: "REGISTER",
    uri: "jabber:iq:register",
    description: "In-Band Registration",
  }),
  Object.freeze({
    key: "SEARCH",
    uri: "jabber:iq:search",
    description: "Jabber Search",
  }),
]);

export function featureDescription(uri) {
  const found = FEATURE_REGISTRY.find((entry) => entry.uri === uri);
  return found ? found.description : null;
}
export function isRegisteredFeature(uri) {
  return FEATURE_REGISTRY.some((entry) => entry.uri === uri);
}
export class DiscoInfo {
  constructor(options = {}) {
    this.identities = options.identities ?? [];
    this.features = [...new Set(options.features ?? [])];
    this.forms = options.forms ?? [];
    this.node = options.node ?? null;
  }
  addIdentity(identity) {
    const exists = this.identities.some((item) =>
      item.category === identity.category && item.type === identity.type &&
      (item.lang ?? "") === (identity.lang ?? ""));
    if (!exists) {
      this.identities.push({ ...identity });
    }
    return this;
  }
  addFeature(uri) {
    if (!this.features.includes(uri)) {
      this.features.push(uri);
    }
    return this;
  }
  removeFeature(uri) {
    this.features = this.features.filter((item) => item !== uri);
    return this;
  }
  supports(uri) {
    return this.features.includes(uri);
  }
  supportsAll(uris) {
    return uris.every((uri) => this.supports(uri));
  }
  supportsAny(uris) {
    return uris.some((uri) => this.supports(uri));
  }
  hasIdentity(category, type) {
    return this.identities.some((item) => item.category === category &&
      (type === undefined || item.type === type));
  }
  toElement() {
    const attrs = { xmlns: NS.DISCO_INFO };
    if (this.node) attrs.node = this.node;
    const children = [];
    for (const identity of this.identities) {
      const identityAttrs = { category: identity.category, type: identity.type };
      if (identity.name) identityAttrs.name = identity.name;
      if (identity.lang) identityAttrs["xml:lang"] = identity.lang;
      children.push(el("identity", identityAttrs));
    }
    for (const feature of [...this.features].sort()) {
      children.push(el("feature", { var: feature }));
    }
    for (const form of this.forms) {
      children.push(form);
    }
    return el("query", attrs, children);
  }
  static fromElement(element) {
    const identities = element.childrenNamed("identity").map((item) => ({
      category: item.getAttr("category"),
      type: item.getAttr("type"),
      name: item.getAttr("name"),
      lang: item.getAttr("xml:lang"),
    }));
    const features = element.childrenNamed("feature").map((item) => item.getAttr("var"));
    const forms = element.children.filter((child) => child.name === "x" && child.xmlns === NS.DATA);
    return new DiscoInfo({ identities, features, forms, node: element.getAttr("node") });
  }
  capsString() {
    const identities = [...this.identities].sort((a, b) => {
      const ka = a.category + "/" + a.type + "/" + (a.lang ?? "") + "/" + (a.name ?? "");
      const kb = b.category + "/" + b.type + "/" + (b.lang ?? "") + "/" + (b.name ?? "");
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    let out = "";
    for (const identity of identities) {
      out += identity.category + "/" + identity.type + "/" + (identity.lang ?? "") + "/" + (identity.name ?? "") + "<";
    }
    for (const feature of [...this.features].sort()) {
      out += feature + "<";
    }
    const parsedForms = this.forms.map((form) => parseForm(form)).filter(Boolean);
    parsedForms.sort((a, b) => {
      const ka = a.formType ?? "";
      const kb = b.formType ?? "";
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    for (const form of parsedForms) {
      out += (form.formType ?? "") + "<";
      const fields = form.fields.filter((field) => field.var !== "FORM_TYPE")
        .sort((a, b) => (a.var < b.var ? -1 : 1));
      for (const field of fields) {
        out += field.var + "<";
        for (const value of [...field.rawValues].sort()) {
          out += value + "<";
        }
      }
    }
    return out;
  }
  capsHash(algorithm = "sha-1") {
    const nodeAlgorithm = algorithm === "sha-1" ? "sha1" : algorithm.replace("-", "");
    return createHash(nodeAlgorithm).update(this.capsString(), "utf8").digest("base64");
  }
  capsElement(node) {
    return el("c", { xmlns: NS.CAPS, hash: "sha-1", node, ver: this.capsHash("sha-1") });
  }
}
export function verifyCaps(info, ver, algorithm = "sha-1") {
  return info.capsHash(algorithm) === ver;
}
export class CapsCache {
  constructor() {
    this.entries = new Map();
  }
  key(node, ver) {
    return node + "#" + ver;
  }
  put(node, ver, info) {
    this.entries.set(this.key(node, ver), info);
    return info;
  }
  get(node, ver) {
    return this.entries.get(this.key(node, ver)) ?? null;
  }
  has(node, ver) {
    return this.entries.has(this.key(node, ver));
  }
  invalidate(node) {
    let removed = 0;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(node + "#")) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }
  get size() {
    return this.entries.size;
  }
}
export function buildDiscoInfoQuery(to, options = {}) {
  const attrs = { xmlns: NS.DISCO_INFO };
  if (options.node) attrs.node = options.node;
  return buildIq({ type: "get", to, id: options.id, children: [el("query", attrs)] });
}
export function buildDiscoItemsQuery(to, options = {}) {
  const attrs = { xmlns: NS.DISCO_ITEMS };
  if (options.node) attrs.node = options.node;
  return buildIq({ type: "get", to, id: options.id, children: [el("query", attrs)] });
}
export function buildDiscoInfoResult(request, info) {
  return iqResult(request, info.toElement());
}
export function parseDiscoInfoResult(element) {
  const iq = parseIq(element);
  if (!iq.payload) return null;
  return DiscoInfo.fromElement(iq.payload);
}
export class DiscoItem {
  constructor(options) {
    this.jid = options.jid;
    this.node = options.node ?? null;
    this.name = options.name ?? null;
  }
  toElement() {
    const attrs = { jid: this.jid };
    if (this.node) attrs.node = this.node;
    if (this.name) attrs.name = this.name;
    return el("item", attrs);
  }
  static fromElement(element) {
    return new DiscoItem({
      jid: element.getAttr("jid"),
      node: element.getAttr("node"),
      name: element.getAttr("name"),
    });
  }
}
export function buildDiscoItemsResult(request, items, node = null) {
  const attrs = { xmlns: NS.DISCO_ITEMS };
  if (node) attrs.node = node;
  const children = items.map((item) => item instanceof DiscoItem ? item.toElement() : new DiscoItem(item).toElement());
  return iqResult(request, el("query", attrs, children));
}
export function parseDiscoItemsResult(element) {
  const iq = parseIq(element);
  if (!iq.payload) return [];
  return iq.payload.childrenNamed("item").map((item) => DiscoItem.fromElement(item));
}
export class DiscoRegistry {
  constructor() {
    this.nodes = new Map();
  }
  register(jid, node, info, items = []) {
    const key = jid + "|" + (node ?? "");
    this.nodes.set(key, { jid, node, info, items });
    return this;
  }
  infoFor(jid, node = null) {
    const entry = this.nodes.get(jid + "|" + (node ?? ""));
    return entry ? entry.info : null;
  }
  itemsFor(jid, node = null) {
    const entry = this.nodes.get(jid + "|" + (node ?? ""));
    return entry ? entry.items : null;
  }
  handleQuery(request) {
    const iq = parseIq(request);
    const to = iq.to;
    const node = iq.payload ? iq.payload.getAttr("node") : null;
    if (iq.payloadXmlns === NS.DISCO_INFO) {
      const info = this.infoFor(to, node) ?? this.infoFor(to, null);
      if (!info) return null;
      return buildDiscoInfoResult(request, info);
    }
    if (iq.payloadXmlns === NS.DISCO_ITEMS) {
      const items = this.itemsFor(to, node);
      if (!items) return null;
      return buildDiscoItemsResult(request, items, node);
    }
    return null;
  }
}
export function clientDiscoInfo(options = {}) {
  const info = new DiscoInfo({
    identities: [{ category: "client", type: options.type ?? "pc", name: options.name ?? "TempleOS-paw" }],
    features: options.features ?? defaultClientFeatures(),
  });
  if (options.software) {
    info.forms.push(buildForm({
      type: "result",
      formType: "urn:xmpp:dataforms:softwareinfo",
      fields: [
        { var: "software", type: "text-single", value: options.software },
        { var: "software_version", type: "text-single", value: options.version ?? "22.0" },
        { var: "os", type: "text-single", value: options.os ?? "TempleOS-paw" },
      ],
    }));
  }
  return info;
}
export function defaultClientFeatures() {
  return [
    NS.DISCO_INFO,
    NS.DISCO_ITEMS,
    NS.CAPS,
    NS.CHATSTATES,
    NS.RECEIPTS,
    NS.MARKERS,
    NS.HINTS,
    NS.PING,
    NS.VERSION,
    NS.TIME,
    NS.MUC,
    NS.MAM,
    NS.CARBONS,
    NS.PUBSUB,
    NS.OMEMO,
    NS.BOOKMARKS,
    NS.MESSAGE_CORRECT,
    NS.REACTIONS,
    NS.REPLY,
  ];
}
export function serverDiscoInfo(domain, options = {}) {
  return new DiscoInfo({
    identities: [{ category: "server", type: "im", name: options.name ?? domain }],
    features: options.features ?? [
      NS.DISCO_INFO,
      NS.DISCO_ITEMS,
      NS.MAM,
      NS.CARBONS,
      NS.PUBSUB,
      NS.BLOCKING,
      NS.PING,
      NS.VERSION,
      NS.TIME,
      NS.ROSTER,
      NS.BOOKMARKS,
      NS.SM,
      NS.CSI,
    ],
  });
}

export function supportsDiscoInfo(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/disco#info");
}
export function supportsDiscoItems(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/disco#items");
}
export function supportsMuc(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/muc");
}
export function supportsMam(info) {
  return Boolean(info) && info.supports("urn:xmpp:mam:2");
}
export function supportsCarbons(info) {
  return Boolean(info) && info.supports("urn:xmpp:carbons:2");
}
export function supportsPubsub(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/pubsub");
}
export function supportsCaps(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/caps");
}
export function supportsChatstates(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/chatstates");
}
export function supportsReceipts(info) {
  return Boolean(info) && info.supports("urn:xmpp:receipts");
}
export function supportsMarkers(info) {
  return Boolean(info) && info.supports("urn:xmpp:chat-markers:0");
}
export function supportsHints(info) {
  return Boolean(info) && info.supports("urn:xmpp:hints");
}
export function supportsPing(info) {
  return Boolean(info) && info.supports("urn:xmpp:ping");
}
export function supportsVersion(info) {
  return Boolean(info) && info.supports("jabber:iq:version");
}
export function supportsTime(info) {
  return Boolean(info) && info.supports("urn:xmpp:time");
}
export function supportsLast(info) {
  return Boolean(info) && info.supports("jabber:iq:last");
}
export function supportsVcard(info) {
  return Boolean(info) && info.supports("vcard-temp");
}
export function supportsOmemo(info) {
  return Boolean(info) && info.supports("urn:xmpp:omemo:2");
}
export function supportsRoster(info) {
  return Boolean(info) && info.supports("jabber:iq:roster");
}
export function supportsBlocking(info) {
  return Boolean(info) && info.supports("urn:xmpp:blocking");
}
export function supportsBookmarks(info) {
  return Boolean(info) && info.supports("urn:xmpp:bookmarks:1");
}
export function supportsHttpUpload(info) {
  return Boolean(info) && info.supports("urn:xmpp:http:upload:0");
}
export function supportsMessageCorrect(info) {
  return Boolean(info) && info.supports("urn:xmpp:message-correct:0");
}
export function supportsReactions(info) {
  return Boolean(info) && info.supports("urn:xmpp:reactions:0");
}
export function supportsReply(info) {
  return Boolean(info) && info.supports("urn:xmpp:reply:0");
}
export function supportsRetract(info) {
  return Boolean(info) && info.supports("urn:xmpp:message-retract:0");
}
export function supportsSm(info) {
  return Boolean(info) && info.supports("urn:xmpp:sm:3");
}
export function supportsCsi(info) {
  return Boolean(info) && info.supports("urn:xmpp:csi:0");
}
export function supportsPush(info) {
  return Boolean(info) && info.supports("urn:xmpp:push:0");
}
export function supportsAvatarMetadata(info) {
  return Boolean(info) && info.supports("urn:xmpp:avatar:metadata");
}
export function supportsNick(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/nick");
}
export function supportsOob(info) {
  return Boolean(info) && info.supports("jabber:x:oob");
}
export function supportsData(info) {
  return Boolean(info) && info.supports("jabber:x:data");
}
export function supportsRsm(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/rsm");
}
export function supportsForward(info) {
  return Boolean(info) && info.supports("urn:xmpp:forward:0");
}
export function supportsDelay(info) {
  return Boolean(info) && info.supports("urn:xmpp:delay");
}
export function supportsStableId(info) {
  return Boolean(info) && info.supports("urn:xmpp:sid:0");
}
export function supportsSpoiler(info) {
  return Boolean(info) && info.supports("urn:xmpp:spoiler:0");
}
export function supportsStyling(info) {
  return Boolean(info) && info.supports("urn:xmpp:styling:0");
}
export function supportsReference(info) {
  return Boolean(info) && info.supports("urn:xmpp:reference:0");
}
export function supportsJingle(info) {
  return Boolean(info) && info.supports("urn:xmpp:jingle:1");
}
export function supportsJingleRtp(info) {
  return Boolean(info) && info.supports("urn:xmpp:jingle:apps:rtp:1");
}
export function supportsIbb(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/ibb");
}
export function supportsSocks5(info) {
  return Boolean(info) && info.supports("http://jabber.org/protocol/bytestreams");
}
export function supportsRegister(info) {
  return Boolean(info) && info.supports("jabber:iq:register");
}
export function supportsSearch(info) {
  return Boolean(info) && info.supports("jabber:iq:search");
}
