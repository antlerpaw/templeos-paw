import { XmlStreamParser, serializeXml, el } from "./xml.mjs";
import { NS, makeMessage, makePresence, makeIq, parseMessage, parsePresence, parseIq, nextStanzaId } from "./stanza.mjs";
import { parseJid, bareJid } from "./jid.mjs";
import { StreamFeatures, streamOpenElement, streamCloseXml, bindRequestElement, sessionRequestElement, TlsStub, StreamNegotiation } from "./stream.mjs";
import { ScramSha1Client, plainInitialResponse, saslAuthElement, saslResponseElement, parseSaslFailure } from "./sasl.mjs";
import {
  Roster, rosterGetIq, rosterSetIq, discoInfoIq, discoItemsIq, DiscoInfo, parseDiscoItems,
  carbonsEnableIq, carbonsDisableIq, unwrapCarbon, pingIq, lastActivityIq, parseLastActivity,
  versionIq, parseVersion, vcardGetIq, vcardSetIq, VCard, pubsubPublishIq, pubsubSubscribeIq,
  pubsubItemsIq, pubsubCreateIq, uploadSlotRequestIq, parseUploadSlot, capsElement, defaultClientDisco,
} from "./services.mjs";
import { mucJoinPresence, parseMucUserPresence } from "./muc.mjs";
import { mamQueryIq, parseMamResult, parseMamFin, mamPrefsIq, parseMamPrefs } from "./mam.mjs";
export class XmppClient {
  constructor(options = {}) {
    this.jid = options.jid ? parseJid(options.jid) : null;
    this.username = options.username ?? this.jid?.local ?? "";
    this.domain = options.domain ?? this.jid?.domain ?? "example.org";
    this.password = options.password ?? "";
    this.resource = options.resource ?? this.jid?.resource ?? "net7";
    this.mechanisms = options.mechanisms ?? ["SCRAM-SHA-1", "PLAIN"];
    this.parser = new XmlStreamParser({ streamMode: true });
    this.negotiation = new StreamNegotiation("client");
    this.tls = new TlsStub();
    this.handlers = new Map();
    this.pendingIq = new Map();
    this.roster = null;
    this.presences = new Map();
    this.rooms = new Map();
    this.features = null;
    this.boundJid = "";
    this.scramClient = null;
    this.transport = null;
    this.sendRawFn = null;
    this.connectResolve = null;
    this.connectReject = null;
    this.disco = defaultClientDisco(options.clientName ?? "net7");
    this.capsNode = options.capsNode ?? "https://templeos-paw.invalid/net7";
    this.mamCollectors = new Map();
    this.iqTimeoutMs = options.iqTimeoutMs ?? 10000;
  }
  get bareJid() {
    return `${this.username}@${this.domain}`;
  }
  get fullJid() {
    return this.boundJid || `${this.bareJid}/${this.resource}`;
  }
  on(event, handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, []);
    this.handlers.get(event).push(handler);
    return this;
  }
  emit(event, ...args) {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
    for (const handler of this.handlers.get("*") ?? []) handler(event, ...args);
  }
  connectToServer(server) {
    const connection = server.connect((data) => this.feed(data));
    this.transport = connection;
    this.sendRawFn = (data) => connection.feed(data);
    return this.beginNegotiation();
  }
  connectWithTransport(sendRawFn) {
    this.sendRawFn = sendRawFn;
    return this.beginNegotiation();
  }
  beginNegotiation() {
    const promise = new Promise((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
    });
    this.negotiation.transition("stream-open-sent");
    this.sendRaw(streamOpenElement({ to: this.domain }));
    return promise;
  }
  sendRaw(data) {
    if (!this.sendRawFn) throw new Error("client not connected to transport");
    this.emit("raw-out", data);
    this.sendRawFn(data);
  }
  send(element) {
    this.sendRaw(serializeXml(element));
  }
  feed(chunk) {
    this.emit("raw-in", chunk);
    let events;
    try {
      events = this.parser.feed(chunk);
    } catch (error) {
      this.emit("error", error);
      if (this.connectReject) this.connectReject(error);
      return;
    }
    for (const event of events) {
      if (event.type === "stream-start") this.emit("stream-start", event.element);
      else if (event.type === "stream-end") this.emit("stream-end");
      else if (event.type === "element") this.handleElement(event.element);
    }
  }
  handleElement(element) {
    if (element.local === "features" || element.name === "stream:features") {
      return this.handleFeatures(element);
    }
    if (element.local === "challenge") return this.handleChallenge(element);
    if (element.local === "success") return this.handleSaslSuccess(element);
    if (element.local === "failure") return this.handleSaslFailure(element);
    if (element.local === "error" && element.name.startsWith("stream:")) {
      const error = new Error(`stream error ${element.text}`);
      this.emit("error", error);
      if (this.connectReject) this.connectReject(error);
      return;
    }
    if (element.local === "iq") return this.handleIq(element);
    if (element.local === "message") return this.handleMessage(element);
    if (element.local === "presence") return this.handlePresence(element);
    this.emit("stanza", element);
  }
  handleFeatures(element) {
    this.features = StreamFeatures.fromElement(element);
    this.emit("features", this.features);
    try {
      this.tls.assertPolicy(this.features);
    } catch (error) {
      if (this.connectReject) this.connectReject(error);
      return;
    }
    if (this.features.mechanisms.length > 0 && !this.negotiation.authenticatedUser) {
      if (this.negotiation.state === "stream-open-sent") {
        this.negotiation.transition("features-received");
      }
      const mechanism = this.features.chooseMechanism(this.mechanisms);
      this.negotiation.mechanism = mechanism;
      this.negotiation.transition("authenticating");
      if (mechanism === "SCRAM-SHA-1") {
        this.scramClient = new ScramSha1Client(this.username, this.password);
        this.send(saslAuthElement(mechanism, this.scramClient.clientFirst()));
      } else if (mechanism === "PLAIN") {
        const initial = plainInitialResponse("", this.username, this.password);
        this.send(saslAuthElement(mechanism, initial));
      } else {
        const error = new Error(`no supported SASL mechanism in ${this.features.mechanisms}`);
        if (this.connectReject) this.connectReject(error);
      }
      return;
    }
    if (this.features.bind && !this.boundJid) {
      if (this.negotiation.state === "stream-restarted") {
        this.negotiation.transition("features-received");
      }
      this.negotiation.transition("binding");
      this.bindIqId = nextStanzaId("bind");
      this.send(bindRequestElement(this.resource, this.bindIqId));
    }
  }
  handleChallenge(element) {
    if (!this.scramClient) return;
    try {
      const response = this.scramClient.clientFinal(element.text.trim());
      this.send(saslResponseElement(response));
    } catch (error) {
      this.emit("error", error);
      if (this.connectReject) this.connectReject(error);
    }
  }
  handleSaslSuccess(element) {
    try {
      if (this.scramClient) this.scramClient.verifyServerFinal(element.text.trim());
    } catch (error) {
      if (this.connectReject) this.connectReject(error);
      return;
    }
    this.scramClient = null;
    this.negotiation.authenticatedUser = this.username;
    this.negotiation.transition("authenticated");
    this.parser.reset();
    this.negotiation.transition("stream-restarted");
    this.sendRaw(streamOpenElement({ to: this.domain }));
  }
  handleSaslFailure(element) {
    const failure = parseSaslFailure(element);
    const error = new Error(`SASL failure ${failure.condition}: ${failure.text}`);
    error.condition = failure.condition;
    this.emit("auth-failure", failure);
    if (this.connectReject) this.connectReject(error);
  }
  handleIq(iq) {
    const parsed = parseIq(iq);
    if (iq.getAttr("id") === this.bindIqId && parsed.type === "result") {
      this.boundJid = iq.child("bind", NS.bind)?.child("jid")?.text ?? "";
      this.negotiation.boundJid = this.boundJid;
      this.negotiation.transition("bound");
      this.emit("bound", this.boundJid);
      if (this.features?.session) {
        this.negotiation.transition("session");
        this.sessionIqId = nextStanzaId("session");
        this.send(sessionRequestElement(this.sessionIqId));
      } else {
        this.finishConnect();
      }
      return;
    }
    if (iq.getAttr("id") === this.sessionIqId) {
      this.negotiation.transition("ready");
      this.finishConnect();
      return;
    }
    if (parsed.type === "set" && parsed.payloadNs === NS.roster) {
      if (this.roster) this.roster.applyPush(parsed.payload);
      this.emit("roster-push", parsed.payload);
      const result = makeIq({ type: "result", id: parsed.id, to: parsed.from });
      this.send(result);
      return;
    }
    if (parsed.type === "get" && parsed.payloadNs === NS.ping) {
      this.send(makeIq({ type: "result", id: parsed.id, to: parsed.from }));
      return;
    }
    if (parsed.type === "get" && parsed.payloadNs === NS.discoInfo) {
      const query = this.disco.toElement();
      this.send(makeIq({ type: "result", id: parsed.id, to: parsed.from, payload: query }));
      return;
    }
    if (parsed.type === "get" && parsed.payloadNs === NS.version) {
      const query = el("query", { xmlns: NS.version }, [
        el("name", {}, "net7"),
        el("version", {}, "14.0"),
      ]);
      this.send(makeIq({ type: "result", id: parsed.id, to: parsed.from, payload: query }));
      return;
    }
    if (parsed.type === "get" && parsed.payloadNs === NS.last) {
      const query = el("query", { xmlns: NS.last, seconds: "0" });
      this.send(makeIq({ type: "result", id: parsed.id, to: parsed.from, payload: query }));
      return;
    }
    if (parsed.type === "get" && parsed.payloadNs === NS.time) {
      const query = el("time", { xmlns: NS.time }, [
        el("tzo", {}, "+00:00"),
        el("utc", {}, new Date().toISOString().replace(/\.\d{3}Z$/, "Z")),
      ]);
      this.send(makeIq({ type: "result", id: parsed.id, to: parsed.from, payload: query }));
      return;
    }
    const pending = this.pendingIq.get(parsed.id);
    if (pending && (parsed.type === "result" || parsed.type === "error")) {
      this.pendingIq.delete(parsed.id);
      clearTimeout(pending.timer);
      if (parsed.type === "error") {
        const error = new Error(`IQ error ${parsed.error?.condition ?? ""}: ${parsed.error?.text ?? ""}`);
        error.condition = parsed.error?.condition;
        error.iq = iq;
        pending.reject(error);
      } else {
        pending.resolve(iq);
      }
      return;
    }
    this.emit("iq", iq, parsed);
  }
  finishConnect() {
    if (this.negotiation.state === "bound") this.negotiation.transition("ready");
    this.emit("ready", this.boundJid);
    if (this.connectResolve) this.connectResolve(this.boundJid);
    this.connectResolve = null;
    this.connectReject = null;
  }
  handleMessage(message) {
    const mamResult = parseMamResult(message);
    if (mamResult && this.mamCollectors.has(mamResult.queryId)) {
      this.mamCollectors.get(mamResult.queryId).push(mamResult);
      this.emit("mam-result", mamResult);
      return;
    }
    const carbon = unwrapCarbon(message);
    if (carbon) {
      this.emit("carbon", carbon);
      if (carbon.inner) this.emit("message", parseMessage(carbon.inner));
      return;
    }
    const parsed = parseMessage(message);
    if (parsed.type === "groupchat" && parsed.from) {
      const roomBare = bareJid(parsed.from);
      if (this.rooms.has(roomBare) && parsed.subject && !parsed.body) {
        this.rooms.get(roomBare).topic = parsed.subject;
        this.emit("muc-topic", roomBare, parsed.subject, parsed);
      }
    }
    const pubsubEvent = message.child("event", NS.pubsubEvent);
    if (pubsubEvent) this.emit("pubsub-event", pubsubEvent, parsed);
    this.emit("message", parsed);
  }
  handlePresence(presence) {
    const parsed = parsePresence(presence);
    const mucUser = parseMucUserPresence(presence);
    if (mucUser && parsed.from) {
      const roomBare = bareJid(parsed.from);
      const nick = parseJid(parsed.from).resource;
      if (mucUser.statusCodes.includes(110)) {
        const room = this.rooms.get(roomBare) ?? { occupants: new Map(), topic: "" };
        room.myNick = nick;
        room.myRole = mucUser.role;
        room.myAffiliation = mucUser.affiliation;
        this.rooms.set(roomBare, room);
        this.emit("muc-self-presence", roomBare, mucUser, parsed);
      }
      const room = this.rooms.get(roomBare);
      if (room) {
        if (parsed.type === "unavailable") room.occupants.delete(nick);
        else room.occupants.set(nick, { nick, ...mucUser, show: parsed.show, status: parsed.status });
      }
      this.emit("muc-presence", roomBare, nick, mucUser, parsed);
    }
    if (parsed.from) {
      if (parsed.type === "unavailable") this.presences.delete(parsed.from);
      else if (!parsed.type || parsed.type === "available") this.presences.set(parsed.from, parsed);
    }
    this.emit("presence", parsed);
  }
  iqRequest(iq) {
    if (!iq.getAttr("id")) iq.setAttr("id", nextStanzaId("iq"));
    const id = iq.getAttr("id");
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingIq.delete(id);
        reject(new Error(`IQ timeout ${id}`));
      }, this.iqTimeoutMs);
      if (timer.unref) timer.unref();
      this.pendingIq.set(id, { resolve, reject, timer });
    });
    this.send(iq);
    return promise;
  }
  async sendMessage(to, body, options = {}) {
    const message = makeMessage({ to, body, id: nextStanzaId("msg"), ...options });
    this.send(message);
    return message.getAttr("id");
  }
  sendChatState(to, state) {
    this.send(makeMessage({ to, chatState: state, id: nextStanzaId("cs") }));
  }
  setPresence(options = {}) {
    const presence = makePresence({
      show: options.show,
      status: options.status,
      priority: options.priority ?? 5,
      caps: options.caps === false ? undefined : capsElement(this.capsNode, this.disco),
      type: options.type,
      to: options.to,
    });
    this.send(presence);
    return presence;
  }
  goUnavailable(status = "") {
    this.send(makePresence({ type: "unavailable", status }));
  }
  subscribe(to) {
    this.send(makePresence({ to: bareJid(to), type: "subscribe" }));
  }
  subscribed(to) {
    this.send(makePresence({ to: bareJid(to), type: "subscribed" }));
  }
  unsubscribe(to) {
    this.send(makePresence({ to: bareJid(to), type: "unsubscribe" }));
  }
  unsubscribed(to) {
    this.send(makePresence({ to: bareJid(to), type: "unsubscribed" }));
  }
  async getRoster() {
    const result = await this.iqRequest(rosterGetIq());
    const query = result.child("query", NS.roster);
    this.roster = Roster.fromQueryElement(this.bareJid, query);
    return this.roster;
  }
  async setRosterItem(jid, options = {}) {
    const result = await this.iqRequest(rosterSetIq({ jid, ...options }));
    if (this.roster) this.roster.set(jid, options);
    return result;
  }
  async removeRosterItem(jid) {
    const item = el("item", { jid: bareJid(jid), subscription: "remove" });
    const iq = makeIq({
      type: "set",
      payload: el("query", { xmlns: NS.roster }, [item]),
    });
    const result = await this.iqRequest(iq);
    if (this.roster) this.roster.remove(jid);
    return result;
  }
  async discoInfo(to, node = "") {
    const result = await this.iqRequest(discoInfoIq(to, node));
    return DiscoInfo.fromElement(result.child("query", NS.discoInfo));
  }
  async discoItems(to, node = "") {
    const result = await this.iqRequest(discoItemsIq(to, node));
    return parseDiscoItems(result.child("query", NS.discoItems));
  }
  async enableCarbons() {
    await this.iqRequest(carbonsEnableIq());
    return true;
  }
  async disableCarbons() {
    await this.iqRequest(carbonsDisableIq());
    return true;
  }
  async ping(to) {
    const started = Date.now();
    await this.iqRequest(pingIq(to));
    return Date.now() - started;
  }
  async lastActivity(to) {
    const result = await this.iqRequest(lastActivityIq(to));
    return parseLastActivity(result.child("query", NS.last));
  }
  async version(to) {
    const result = await this.iqRequest(versionIq(to));
    return parseVersion(result.child("query", NS.version));
  }
  async getVCard(to = undefined) {
    const result = await this.iqRequest(vcardGetIq(to));
    return VCard.fromElement(result.child("vCard", NS.vcard));
  }
  async setVCard(card) {
    await this.iqRequest(vcardSetIq(card));
    return true;
  }
  joinRoom(roomJid, nick, options = {}) {
    const bare = bareJid(roomJid);
    if (!this.rooms.has(bare)) this.rooms.set(bare, { occupants: new Map(), topic: "" });
    this.send(mucJoinPresence(bare, nick, options));
  }
  leaveRoom(roomJid, nick, status = "") {
    this.send(makePresence({ to: `${bareJid(roomJid)}/${nick}`, type: "unavailable", status }));
    this.rooms.delete(bareJid(roomJid));
  }
  sendGroupMessage(roomJid, body, options = {}) {
    return this.sendMessage(bareJid(roomJid), body, { type: "groupchat", ...options });
  }
  setRoomTopic(roomJid, topic) {
    const message = makeMessage({ to: bareJid(roomJid), type: "groupchat", subject: topic });
    this.send(message);
  }
  async mamQuery(options = {}) {
    const { iq, queryId } = mamQueryIq(options);
    const collected = [];
    this.mamCollectors.set(queryId, collected);
    try {
      const result = await this.iqRequest(iq);
      return { results: collected, fin: parseMamFin(result), queryId };
    } finally {
      this.mamCollectors.delete(queryId);
    }
  }
  async mamPreferences(prefs = null) {
    const result = await this.iqRequest(mamPrefsIq(prefs));
    return parseMamPrefs(result.child("prefs", NS.mam));
  }
  async pubsubCreate(to, node) {
    return this.iqRequest(pubsubCreateIq(to, node));
  }
  async pubsubPublish(to, node, itemId, payload) {
    return this.iqRequest(pubsubPublishIq(to, node, itemId, payload));
  }
  async pubsubSubscribe(to, node) {
    return this.iqRequest(pubsubSubscribeIq(to, node, this.bareJid));
  }
  async pubsubItems(to, node, max = 0) {
    const result = await this.iqRequest(pubsubItemsIq(to, node, max));
    const itemsEl = result.child("pubsub", NS.pubsub)?.child("items");
    return (itemsEl?.childrenNamed("item") ?? []).map((item) => ({
      id: item.getAttr("id") ?? "",
      payload: item.elementChildren()[0] ?? null,
    }));
  }
  async requestUploadSlot(to, filename, size, contentType) {
    const result = await this.iqRequest(uploadSlotRequestIq(to, filename, size, contentType));
    return parseUploadSlot(result.child("slot", NS.upload));
  }
  setCsiActive(active) {
    this.send(el(active ? "active" : "inactive", { xmlns: "urn:xmpp:csi:0" }));
  }
  disconnect() {
    try {
      this.goUnavailable("bye");
    } catch {
      void 0;
    }
    this.sendRaw(streamCloseXml());
    if (this.transport) this.transport.close();
  }
}
export function createInMemoryPair(server, clientOptions) {
  const client = new XmppClient(clientOptions);
  return { client, connect: () => client.connectToServer(server) };
}
