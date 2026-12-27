import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
import { Jid, bareJid } from "./jid.mjs";
import {
  buildChatStateMessage,
  buildIq,
  buildMarkerMessage,
  buildMessage,
  buildPing,
  buildPresence,
  buildReceiptMessage,
  buildTimeQuery,
  buildTimeResult,
  buildVersionQuery,
  buildVersionResult,
  iqError,
  iqResult,
  nextStanzaId,
  parseIq,
  parseMessage,
  parsePresence,
  parseTimeResult,
  parseVersionResult,
} from "./stanza.mjs";
import {
  XmppStreamParser,
  buildStreamClose,
  buildStreamFeatures,
  buildStreamOpen,
  createTransportPair,
  parseStreamError,
  parseStreamFeatures,
} from "./stream.mjs";
import { SaslClientSession, chooseMechanism, parseFailure } from "./sasl.mjs";
import {
  PresenceTracker,
  Roster,
  buildProbe,
  buildRosterGet,
  buildRosterRemove,
  buildRosterSet,
  buildSubscribe,
  buildSubscribed,
  buildUnsubscribe,
  buildUnsubscribed,
} from "./roster-presence.mjs";
import {
  CapsCache,
  buildDiscoInfoQuery,
  buildDiscoItemsQuery,
  clientDiscoInfo,
  parseDiscoInfoResult,
  parseDiscoItemsResult,
} from "./disco-caps.mjs";
import {
  buildMucAdminQuery,
  buildMucAffiliationListQuery,
  buildMucDestroy,
  buildMucInvite,
  buildMucJoin,
  buildMucLeave,
  buildMucMessage,
  buildMucOwnerConfigQuery,
  buildMucOwnerConfigSubmit,
  buildMucPrivateMessage,
  parseMucInvite,
  parseMucPresence,
} from "./muc.mjs";
import {
  MamQueryCollector,
  buildMamMetadataQuery,
  buildMamPrefsGet,
  buildMamPrefsSet,
  buildMamQuery,
  parseMamFin,
  parseMamResult,
} from "./mam.mjs";
import {
  buildCarbonsDisable,
  buildCarbonsEnable,
  buildPubSubCreateNode,
  buildPubSubDeleteNode,
  buildPubSubItemsQuery,
  buildPubSubPublish,
  buildPubSubRetract,
  buildPubSubSubscribe,
  buildPubSubUnsubscribe,
  parsePubSubEvent,
  unwrapCarbon,
} from "./carbons-pubsub.mjs";
import { OmemoDevice, OmemoStore, OMEMO_NODE_BUNDLES, OMEMO_NODE_DEVICES } from "./omemo.mjs";
import { parseStanzaError } from "./errors.mjs";
export class XmppClient {
  constructor(options) {
    this.jid = Jid.parse(options.jid);
    this.bareJid = this.jid.bare;
    this.domain = this.jid.domain;
    this.username = this.jid.local;
    this.password = options.password;
    this.resource = options.resource ?? this.jid.resource ?? "paw";
    this.fullJid = null;
    this.mechanismPreference = options.mechanisms ?? ["SCRAM-SHA-256", "SCRAM-SHA-1", "PLAIN"];
    this.transport = null;
    this.state = "disconnected";
    this.handlers = new Map();
    this.pendingIq = new Map();
    this.roster = new Roster(this.bareJid);
    this.presenceTracker = new PresenceTracker();
    this.capsCache = new CapsCache();
    this.discoInfo = options.discoInfo ?? clientDiscoInfo({
      name: options.clientName ?? "TempleOS-paw",
      software: options.clientName ?? "TempleOS-paw",
      version: options.version ?? "22.0",
    });
    this.capsNode = options.capsNode ?? "https://templeos-paw.example/client";
    this.mucRooms = new Map();
    this.mamCollectors = new Map();
    this.sasl = null;
    this.connectResolve = null;
    this.connectReject = null;
    this.features = null;
    this.serverFeatures = null;
    this.omemoDevice = options.omemoDevice ?? null;
    this.omemoStore = this.omemoDevice ? new OmemoStore(this.omemoDevice) : null;
    this.autoApproveSubscriptions = options.autoApproveSubscriptions ?? false;
    this.lastPresence = null;
    this.resetParser();
  }
  resetParser() {
    this.parser = new XmppStreamParser({
      onStreamOpen: (element) => this.emit("stream-open", element),
      onStreamClose: () => this.emit("stream-close"),
      onElement: (element) => this.handleElement(element),
    });
  }
  on(event, handler) {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, []);
    }
    this.handlers.get(event).push(handler);
    return this;
  }
  off(event, handler) {
    const list = this.handlers.get(event);
    if (list) {
      this.handlers.set(event, list.filter((item) => item !== handler));
    }
    return this;
  }
  emit(event, payload) {
    const list = this.handlers.get(event) ?? [];
    for (const handler of [...list]) {
      handler(payload);
    }
    const anyList = this.handlers.get("*") ?? [];
    for (const handler of [...anyList]) {
      handler(event, payload);
    }
  }
  connect(transport) {
    this.transport = transport;
    transport.onData = (data) => {
      try {
        this.parser.push(data);
      } catch (error) {
        this.emit("error", error);
        if (this.connectReject) {
          this.connectReject(error);
          this.connectResolve = null;
          this.connectReject = null;
        }
      }
    };
    transport.onClose = () => {
      this.state = "disconnected";
      this.emit("close");
    };
    this.state = "connecting";
    const promise = new Promise((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
    });
    this.sendRaw(buildStreamOpen({ to: this.domain, xmlns: NS.CLIENT }));
    return promise;
  }
  sendRaw(text) {
    if (!this.transport) {
      throw new Error("client not connected to a transport");
    }
    this.transport.send(text);
  }
  send(element) {
    if (typeof element === "string") {
      this.sendRaw(element);
    } else {
      this.sendRaw(element.toXml());
    }
    this.emit("sent", element);
  }
  disconnect() {
    if (this.state === "ready") {
      this.send(buildPresence({ type: "unavailable" }));
    }
    this.sendRaw(buildStreamClose());
    this.state = "disconnected";
    if (this.transport) {
      this.transport.close();
    }
  }
  handleElement(element) {
    this.emit("element", element);
    if (element.name === "stream:features") {
      return this.handleFeatures(element);
    }
    if (element.name === "challenge") {
      const response = this.sasl.handleChallenge(element);
      this.send(response);
      return;
    }
    if (element.name === "success") {
      this.sasl.handleSuccess(element);
      this.state = "restarting";
      this.resetParser();
      this.sendRaw(buildStreamOpen({ to: this.domain, xmlns: NS.CLIENT }));
      return;
    }
    if (element.name === "failure") {
      const failure = parseFailure(element);
      const error = new Error("SASL failure: " + (failure ? failure.condition : "unknown"));
      this.emit("auth-failure", failure);
      if (this.connectReject) {
        this.connectReject(error);
        this.connectResolve = null;
        this.connectReject = null;
      }
      return;
    }
    if (element.name === "stream:error") {
      const streamError = parseStreamError(element);
      this.emit("stream-error", streamError);
      if (this.connectReject) {
        this.connectReject(new Error("stream error: " + streamError.condition));
        this.connectResolve = null;
        this.connectReject = null;
      }
      return;
    }
    if (element.name === "iq") {
      return this.handleIq(element);
    }
    if (element.name === "message") {
      return this.handleMessage(element);
    }
    if (element.name === "presence") {
      return this.handlePresence(element);
    }
    this.emit("unknown", element);
  }
  handleFeatures(element) {
    const features = parseStreamFeatures(element);
    this.features = features;
    this.emit("features", features);
    if (this.state === "connecting") {
      const mechanism = chooseMechanism(features.mechanisms, this.mechanismPreference);
      if (!mechanism) {
        const error = new Error("no acceptable SASL mechanism offered: " + features.mechanisms.join(","));
        if (this.connectReject) this.connectReject(error);
        return;
      }
      this.sasl = new SaslClientSession({
        username: this.username,
        password: this.password,
        mechanism,
      });
      this.state = "authenticating";
      this.send(this.sasl.start());
      return;
    }
    if (this.state === "restarting") {
      this.serverFeatures = features;
      this.state = "binding";
      const bindIq = buildIq({
        type: "set",
        id: nextStanzaId("bind"),
        children: [el("bind", { xmlns: NS.BIND }, [el("resource", {}, [], this.resource)])],
      });
      this.sendIq(bindIq).then((result) => {
        const bind = result.payload;
        const jidElement = bind ? bind.child("jid") : null;
        this.fullJid = jidElement ? jidElement.textContent() : this.bareJid + "/" + this.resource;
        this.resource = Jid.parse(this.fullJid).resource;
        this.state = "ready";
        this.emit("ready", this.fullJid);
        if (this.connectResolve) {
          this.connectResolve(this.fullJid);
          this.connectResolve = null;
          this.connectReject = null;
        }
      }).catch((error) => {
        if (this.connectReject) {
          this.connectReject(error);
          this.connectResolve = null;
          this.connectReject = null;
        }
      });
    }
  }
  sendIq(element) {
    const id = element.getAttr("id") ?? nextStanzaId("iq");
    element.setAttr("id", id);
    const promise = new Promise((resolve, reject) => {
      this.pendingIq.set(id, { resolve, reject });
    });
    this.send(element);
    return promise;
  }
  handleIq(element) {
    const iq = parseIq(element);
    if (iq.type === "result" || iq.type === "error") {
      const pending = this.pendingIq.get(iq.id);
      if (pending) {
        this.pendingIq.delete(iq.id);
        if (iq.type === "error") {
          pending.reject(iq.error ?? parseStanzaError(element) ?? new Error("iq error"));
        } else {
          pending.resolve(iq);
        }
        return;
      }
      this.emit("iq-result", iq);
      return;
    }
    if (iq.payloadXmlns === NS.ROSTER && iq.type === "set") {
      const changes = this.roster.applyQueryElement(iq.payload);
      this.emit("roster-push", changes);
      this.send(iqResult(element));
      return;
    }
    if (iq.payloadXmlns === NS.PING && iq.type === "get") {
      this.send(iqResult(element));
      return;
    }
    if (iq.payloadXmlns === NS.VERSION && iq.type === "get") {
      this.send(buildVersionResult(element, { name: "TempleOS-paw", version: "22.0", os: "TempleOS-paw" }));
      return;
    }
    if (iq.payloadXmlns === NS.TIME && iq.type === "get") {
      this.send(buildTimeResult(element, new Date(), "+00:00"));
      return;
    }
    if (iq.payloadXmlns === NS.DISCO_INFO && iq.type === "get") {
      const node = iq.payload.getAttr("node");
      const info = this.discoInfo;
      const replyInfo = node ? Object.assign(Object.create(Object.getPrototypeOf(info)), info, { node }) : info;
      this.send(iqResult(element, replyInfo.toElement()));
      return;
    }
    if (iq.payloadXmlns === NS.DISCO_ITEMS && iq.type === "get") {
      this.send(iqResult(element, el("query", { xmlns: NS.DISCO_ITEMS })));
      return;
    }
    if (iq.payloadXmlns === NS.LAST && iq.type === "get") {
      this.send(iqResult(element, el("query", { xmlns: NS.LAST, seconds: "0" })));
      return;
    }
    this.emit("iq", iq);
    if (iq.type === "get" || iq.type === "set") {
      const handlers = this.handlers.get("iq-request") ?? [];
      if (handlers.length === 0) {
        this.send(iqError(element, "feature-not-implemented"));
      }
    }
  }
  handleMessage(element) {
    const carbon = unwrapCarbon(element);
    if (carbon) {
      this.emit("carbon", carbon);
      this.emit("message", carbon.message);
      return;
    }
    const mamResult = parseMamResult(element);
    if (mamResult) {
      const collector = this.mamCollectors.get(mamResult.queryId);
      if (collector) {
        collector.accept(element);
      }
      this.emit("mam-result", mamResult);
      return;
    }
    const pubsubEvent = parsePubSubEvent(element);
    if (pubsubEvent) {
      this.emit("pubsub-event", pubsubEvent);
      return;
    }
    const invite = parseMucInvite(element);
    if (invite) {
      this.emit("muc-invite", invite);
    }
    const message = parseMessage(element);
    if (message.type === "groupchat") {
      this.emit("groupchat", message);
    }
    if (message.chatState) {
      this.emit("chat-state", message);
    }
    if (message.receiptFor) {
      this.emit("receipt", message);
    }
    if (message.marker) {
      this.emit("marker", message);
    }
    if (message.error) {
      this.emit("message-error", message);
    }
    this.emit("message", message);
  }
  handlePresence(element) {
    const presence = parsePresence(element);
    const from = presence.from ? Jid.tryParse(presence.from) : null;
    if (from && from.domain.startsWith("conference.")) {
      const mucPresence = parseMucPresence(element);
      const roomJid = from.bare;
      let room = this.mucRooms.get(roomJid);
      if (!room) {
        room = { jid: roomJid, occupants: new Map(), selfNick: null, subject: null };
        this.mucRooms.set(roomJid, room);
      }
      if (mucPresence.type === "unavailable" || mucPresence.type === "error") {
        room.occupants.delete(from.resource);
      } else if (from.resource) {
        room.occupants.set(from.resource, mucPresence);
      }
      if (mucPresence.isSelf) {
        room.selfNick = from.resource;
        if (room.joinResolve) {
          room.joinResolve(mucPresence);
          room.joinResolve = null;
          room.joinReject = null;
        }
      }
      if (mucPresence.type === "error" && room.joinReject) {
        room.joinReject(mucPresence.error ?? new Error("MUC join failed"));
        room.joinResolve = null;
        room.joinReject = null;
      }
      this.emit("muc-presence", mucPresence);
      return;
    }
    if (presence.type === "subscribe") {
      this.roster.pendingIn.add(bareJid(presence.from));
      this.emit("subscribe-request", presence);
      if (this.autoApproveSubscriptions) {
        this.approveSubscription(presence.from);
      }
      return;
    }
    if (presence.type && ["subscribed", "unsubscribe", "unsubscribed"].includes(presence.type)) {
      this.roster.applyPresenceSubscription(presence);
      this.emit("subscription", presence);
      return;
    }
    const update = this.presenceTracker.update(presence);
    this.emit("presence", { presence, update });
  }
  sendMessage(to, body, options = {}) {
    const message = buildMessage({
      to,
      type: options.type ?? "chat",
      body,
      subject: options.subject,
      thread: options.thread,
      id: options.id,
      chatState: options.chatState,
      requestReceipt: options.requestReceipt,
      markable: options.markable,
      originId: options.originId,
      replaceId: options.replaceId,
      replyTo: options.replyTo,
      noCopy: options.noCopy,
      privateCarbon: options.privateCarbon,
      children: options.children,
    });
    this.send(message);
    return message.getAttr("id");
  }
  sendChatState(to, state, options = {}) {
    const message = buildChatStateMessage(to, state, options);
    this.send(message);
    return message.getAttr("id");
  }
  sendReceipt(to, receiptFor, options = {}) {
    this.send(buildReceiptMessage(to, receiptFor, options));
  }
  sendMarker(to, kind, markerId, options = {}) {
    this.send(buildMarkerMessage(to, kind, markerId, options));
  }
  setPresence(options = {}) {
    const caps = options.caps === false ? null : {
      node: this.capsNode,
      ver: this.discoInfo.capsHash("sha-1"),
      hash: "sha-1",
    };
    const presence = buildPresence({
      show: options.show,
      status: options.status,
      priority: options.priority ?? 5,
      caps,
      nick: options.nick,
      id: options.id,
    });
    this.lastPresence = presence;
    this.send(presence);
    return presence;
  }
  setUnavailable(status = null) {
    const presence = buildPresence({ type: "unavailable", status });
    this.lastPresence = null;
    this.send(presence);
    return presence;
  }
  async fetchRoster() {
    const result = await this.sendIq(buildRosterGet());
    if (result.payload) {
      this.roster.replaceFromQuery(result.payload);
    }
    this.emit("roster", this.roster.list());
    return this.roster.list();
  }
  async addRosterItem(jid, options = {}) {
    const result = await this.sendIq(buildRosterSet({
      jid,
      name: options.name,
      groups: options.groups ?? [],
    }));
    return result;
  }
  async removeRosterItem(jid) {
    return this.sendIq(buildRosterRemove(jid));
  }
  subscribe(jid, options = {}) {
    this.send(buildSubscribe(jid, options));
  }
  approveSubscription(jid) {
    this.send(buildSubscribed(jid));
  }
  denySubscription(jid) {
    this.send(buildUnsubscribed(jid));
  }
  unsubscribe(jid) {
    this.send(buildUnsubscribe(jid));
  }
  probe(jid) {
    this.send(buildProbe(jid));
  }
  async discoInfoQuery(to, node = null) {
    const result = await this.sendIq(buildDiscoInfoQuery(to, { node }));
    const info = parseDiscoInfoResult(result.element);
    if (node && node.includes("#")) {
      const [capsNode, ver] = node.split("#");
      this.capsCache.put(capsNode, ver, info);
    }
    return info;
  }
  async discoItemsQuery(to, node = null) {
    const result = await this.sendIq(buildDiscoItemsQuery(to, { node }));
    return parseDiscoItemsResult(result.element);
  }
  async ping(to) {
    const started = Date.now();
    await this.sendIq(buildPing(to));
    return Date.now() - started;
  }
  async versionQuery(to) {
    const result = await this.sendIq(buildVersionQuery(to));
    return parseVersionResult(result.element);
  }
  async timeQuery(to) {
    const result = await this.sendIq(buildTimeQuery(to));
    return parseTimeResult(result.element);
  }
  async enableCarbons() {
    return this.sendIq(buildCarbonsEnable());
  }
  async disableCarbons() {
    return this.sendIq(buildCarbonsDisable());
  }
  async mamQuery(options = {}) {
    const queryElement = buildMamQuery(options);
    const query = queryElement.child("query", NS.MAM);
    const queryId = query.getAttr("queryid");
    const collector = new MamQueryCollector(queryId);
    this.mamCollectors.set(queryId, collector);
    try {
      const result = await this.sendIq(queryElement);
      const fin = parseMamFin(result.element);
      collector.fin = fin;
      return {
        results: collector.results,
        messages: collector.messages(),
        bodies: collector.bodies(),
        fin,
        complete: fin ? fin.complete : false,
      };
    } finally {
      this.mamCollectors.delete(queryId);
    }
  }
  async mamPrefs() {
    const result = await this.sendIq(buildMamPrefsGet());
    return result.payload;
  }
  async setMamPrefs(prefs) {
    const result = await this.sendIq(buildMamPrefsSet(prefs));
    return result.payload;
  }
  async mamMetadata(to = null) {
    const result = await this.sendIq(buildMamMetadataQuery({ to }));
    return result.payload;
  }
  mucJoin(roomJid, nick, options = {}) {
    const room = { jid: bareJid(roomJid), occupants: new Map(), selfNick: null, subject: null };
    this.mucRooms.set(room.jid, room);
    const promise = new Promise((resolve, reject) => {
      room.joinResolve = resolve;
      room.joinReject = reject;
    });
    this.send(buildMucJoin(room.jid, nick, options));
    return promise;
  }
  mucLeave(roomJid, nick, options = {}) {
    const room = this.mucRooms.get(bareJid(roomJid));
    const effectiveNick = nick ?? (room ? room.selfNick : null);
    this.send(buildMucLeave(bareJid(roomJid), effectiveNick, options));
    this.mucRooms.delete(bareJid(roomJid));
  }
  mucMessage(roomJid, body, options = {}) {
    const message = buildMucMessage(bareJid(roomJid), body, options);
    this.send(message);
    return message.getAttr("id");
  }
  mucPrivateMessage(roomJid, nick, body, options = {}) {
    const message = buildMucPrivateMessage(bareJid(roomJid), nick, body, options);
    this.send(message);
    return message.getAttr("id");
  }
  mucSetSubject(roomJid, subject) {
    const message = buildMessage({
      to: bareJid(roomJid),
      type: "groupchat",
      subject,
    });
    this.send(message);
    return message.getAttr("id");
  }
  mucInvite(roomJid, invitee, options = {}) {
    this.send(buildMucInvite(bareJid(roomJid), invitee, options));
  }
  async mucAdmin(roomJid, items) {
    return this.sendIq(buildMucAdminQuery(bareJid(roomJid), items));
  }
  async mucKick(roomJid, nick, reason = null) {
    return this.mucAdmin(roomJid, [{ nick, role: "none", reason }]);
  }
  async mucBan(roomJid, jid, reason = null) {
    return this.mucAdmin(roomJid, [{ jid, affiliation: "outcast", reason }]);
  }
  async mucSetRole(roomJid, nick, role, reason = null) {
    return this.mucAdmin(roomJid, [{ nick, role, reason }]);
  }
  async mucSetAffiliation(roomJid, jid, affiliation, reason = null) {
    return this.mucAdmin(roomJid, [{ jid, affiliation, reason }]);
  }
  async mucAffiliations(roomJid, affiliation) {
    const result = await this.sendIq(buildMucAffiliationListQuery(bareJid(roomJid), affiliation));
    if (!result.payload) return [];
    return result.payload.childrenNamed("item").map((item) => ({
      jid: item.getAttr("jid"),
      affiliation: item.getAttr("affiliation"),
      nick: item.getAttr("nick"),
      role: item.getAttr("role"),
    }));
  }
  async mucConfig(roomJid) {
    const result = await this.sendIq(buildMucOwnerConfigQuery(bareJid(roomJid)));
    return result.payload ? result.payload.children.find((child) => child.name === "x") : null;
  }
  async mucSubmitConfig(roomJid, form) {
    return this.sendIq(buildMucOwnerConfigSubmit(bareJid(roomJid), form));
  }
  async mucDestroy(roomJid, options = {}) {
    return this.sendIq(buildMucDestroy(bareJid(roomJid), options));
  }
  async pubsubCreate(service, nodeId, options = {}) {
    return this.sendIq(buildPubSubCreateNode(service, nodeId, options));
  }
  async pubsubPublish(service, nodeId, item, options = {}) {
    const result = await this.sendIq(buildPubSubPublish(service, nodeId, item, options));
    const publish = result.payload ? result.payload.child("publish") : null;
    const itemElement = publish ? publish.child("item") : null;
    return itemElement ? itemElement.getAttr("id") : item.id;
  }
  async pubsubSubscribe(service, nodeId, options = {}) {
    const result = await this.sendIq(buildPubSubSubscribe(service, nodeId, this.bareJid, options));
    const subscription = result.payload ? result.payload.child("subscription") : null;
    return subscription ? {
      node: subscription.getAttr("node"),
      jid: subscription.getAttr("jid"),
      subid: subscription.getAttr("subid"),
      state: subscription.getAttr("subscription"),
    } : null;
  }
  async pubsubUnsubscribe(service, nodeId, options = {}) {
    return this.sendIq(buildPubSubUnsubscribe(service, nodeId, this.bareJid, options));
  }
  async pubsubItems(service, nodeId, options = {}) {
    const result = await this.sendIq(buildPubSubItemsQuery(service, nodeId, options));
    const itemsElement = result.payload ? result.payload.child("items") : null;
    if (!itemsElement) return [];
    return itemsElement.childrenNamed("item").map((item) => ({
      id: item.getAttr("id"),
      publisher: item.getAttr("publisher"),
      payload: item.children[0] ?? null,
    }));
  }
  async pubsubRetract(service, nodeId, itemId, options = {}) {
    return this.sendIq(buildPubSubRetract(service, nodeId, itemId, options));
  }
  async pubsubDelete(service, nodeId) {
    return this.sendIq(buildPubSubDeleteNode(service, nodeId));
  }
  async pepPublish(nodeId, item) {
    return this.pubsubPublish(this.bareJid, nodeId, item);
  }
  async pepItems(ownerBare, nodeId, options = {}) {
    return this.pubsubItems(ownerBare, nodeId, options);
  }
  async block(jid) {
    return this.sendIq(buildIq({
      type: "set",
      children: [el("block", { xmlns: NS.BLOCKING }, [el("item", { jid: bareJid(jid) })])],
    }));
  }
  async unblock(jid = null) {
    const children = jid ? [el("item", { jid: bareJid(jid) })] : [];
    return this.sendIq(buildIq({
      type: "set",
      children: [el("unblock", { xmlns: NS.BLOCKING }, children)],
    }));
  }
  async blocklist() {
    const result = await this.sendIq(buildIq({
      type: "get",
      children: [el("blocklist", { xmlns: NS.BLOCKING })],
    }));
    if (!result.payload) return [];
    return result.payload.childrenNamed("item").map((item) => item.getAttr("jid"));
  }
  async getVcard(jid = null) {
    const result = await this.sendIq(buildIq({
      type: "get",
      to: jid,
      children: [el("vCard", { xmlns: NS.VCARD })],
    }));
    const vcard = {};
    if (result.payload) {
      for (const child of result.payload.children) {
        vcard[child.name] = child.textContent();
      }
    }
    return vcard;
  }
  async setVcard(vcard) {
    const children = Object.entries(vcard).map(([key, value]) => el(key, {}, [], String(value)));
    return this.sendIq(buildIq({
      type: "set",
      children: [el("vCard", { xmlns: NS.VCARD }, children)],
    }));
  }
  enableOmemo(device = null) {
    this.omemoDevice = device ?? new OmemoDevice();
    this.omemoStore = new OmemoStore(this.omemoDevice);
    return this.omemoDevice;
  }
  async publishOmemoBundle() {
    if (!this.omemoDevice) {
      this.enableOmemo();
    }
    const deviceId = this.omemoDevice.deviceId;
    await this.pepPublish(OMEMO_NODE_BUNDLES, {
      id: String(deviceId),
      payload: this.omemoDevice.bundleElement(),
    });
    await this.pepPublish(OMEMO_NODE_DEVICES, {
      id: "current",
      payload: this.omemoDevice.devicesElement([deviceId]),
    });
    return deviceId;
  }
  async fetchOmemoDevices(bare) {
    const items = await this.pepItems(bare, OMEMO_NODE_DEVICES);
    if (items.length === 0 || !items[0].payload) return [];
    return OmemoDevice.parseDevicesElement(items[0].payload);
  }
  async fetchOmemoBundle(bare, deviceId) {
    const items = await this.pepItems(bare, OMEMO_NODE_BUNDLES, { itemIds: [String(deviceId)] });
    if (items.length === 0 || !items[0].payload) return null;
    return OmemoDevice.parseBundleElement(items[0].payload, deviceId);
  }
}
export async function connectClientToServer(server, options) {
  const [clientTransport, serverTransport] = createTransportPair();
  server.attach(serverTransport);
  const client = new XmppClient(options);
  await client.connect(clientTransport);
  return client;
}
