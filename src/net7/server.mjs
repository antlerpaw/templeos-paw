import { XmlStreamParser, el, serializeXml } from "./xml.mjs";
import { NS, makeMessage, makePresence, makeIq, iqResult, iqError, messageError, parsePresence, nextStanzaId } from "./stanza.mjs";
import { parseJid, bareJid } from "./jid.mjs";
import { StreamFeatures, streamOpenElement, streamCloseXml, streamErrorElement, TlsStub } from "./stream.mjs";
import { parsePlainResponse, ScramSha1Server, makeScramCredentials, saslChallengeElement, saslSuccessElement, saslFailureElement, SaslError } from "./sasl.mjs";
import { Roster, PresenceSubscriptionFsm, DiscoInfo, discoItemsElement, wrapCarbon, lastActivityElement, versionElement, entityTimeElement, VCard, PubSubService, UploadSlotService, uploadSlotElement, defaultClientDisco } from "./services.mjs";
import { MucService, MucError, parseMucUserPresence } from "./muc.mjs";
import { MamArchive, parseMamQuery, parseMamPrefs } from "./mam.mjs";
export class XmppServer {
  constructor(options = {}) {
    this.domain = options.domain ?? "example.org";
    this.mucDomain = options.mucDomain ?? `conference.${this.domain}`;
    this.pubsubDomain = options.pubsubDomain ?? `pubsub.${this.domain}`;
    this.uploadDomain = options.uploadDomain ?? `upload.${this.domain}`;
    this.users = new Map();
    this.sessions = new Map();
    this.rosters = new Map();
    this.pendingIn = new Set();
    this.archives = new Map();
    this.roomArchives = new Map();
    this.vcards = new Map();
    this.offline = new Map();
    this.lastActivity = new Map();
    this.carbonEnabled = new Set();
    this.muc = new MucService(this.mucDomain);
    this.pubsub = new PubSubService(this.pubsubDomain);
    this.uploads = new UploadSlotService(options.uploadBaseUrl ?? `https://${this.uploadDomain}`, options.maxUploadSize);
    this.tls = new TlsStub({ offered: true, required: false });
    this.allowRegistration = options.allowRegistration ?? true;
    this.serverName = options.name ?? "net7 TempleOS-paw";
    this.version = options.version ?? "14.0";
    this.startedAt = new Date();
    this.connectionCounter = 0;
  }
  addUser(localpart, password, options = {}) {
    const bare = `${localpart}@${this.domain}`;
    const user = {
      localpart,
      bareJid: bare,
      password,
      scram: makeScramCredentials(password, options.salt, options.iterations ?? 4096),
      createdAt: new Date(),
    };
    this.users.set(localpart, user);
    this.rosterFor(bare);
    this.archiveFor(bare);
    return user;
  }
  hasUser(localpart) {
    return this.users.has(localpart);
  }
  rosterFor(bare) {
    const key = bareJid(bare);
    if (!this.rosters.has(key)) this.rosters.set(key, new Roster(key));
    return this.rosters.get(key);
  }
  archiveFor(bare) {
    const key = bareJid(bare);
    if (!this.archives.has(key)) this.archives.set(key, new MamArchive(key));
    return this.archives.get(key);
  }
  roomArchiveFor(roomBare) {
    const key = bareJid(roomBare);
    if (!this.roomArchives.has(key)) this.roomArchives.set(key, new MamArchive(key));
    return this.roomArchives.get(key);
  }
  connect(onData) {
    this.connectionCounter += 1;
    const connection = new ServerConnection(this, onData, this.connectionCounter);
    return connection;
  }
  sessionsFor(bare) {
    const key = bareJid(bare);
    return [...this.sessions.values()].filter((session) => session.bareJid === key);
  }
  sessionFor(fullJid) {
    return this.sessions.get(fullJid) ?? null;
  }
  isOnline(bare) {
    return this.sessionsFor(bare).some((session) => session.presenceType !== "unavailable");
  }
  sendToSession(session, element) {
    if (session && !session.closed) session.send(element);
  }
  sendToFull(fullJid, element) {
    const session = this.sessionFor(fullJid);
    if (!session) return false;
    session.send(element);
    return true;
  }
  sendToBare(bare, element) {
    const sessions = this.sessionsFor(bare);
    for (const session of sessions) session.send(element.clone());
    return sessions.length;
  }
  deliverToBare(bare, element) {
    const sessions = this.sessionsFor(bare).filter((s) => s.presenceType !== "unavailable");
    if (sessions.length === 0) return [];
    const available = sessions.filter((s) => s.priority >= 0);
    const pool = available.length > 0 ? available : sessions;
    const maxPriority = Math.max(...pool.map((s) => s.priority));
    const targets = pool.filter((s) => s.priority === maxPriority);
    for (const session of targets) session.send(element.clone());
    return targets;
  }
  carbonCopies(ownerBare, inner, direction, excludeFullJids) {
    for (const session of this.sessionsFor(ownerBare)) {
      if (excludeFullJids.has(session.fullJid)) continue;
      if (!this.carbonEnabled.has(session.fullJid)) continue;
      session.send(wrapCarbon(inner, direction, ownerBare));
    }
  }
  queueOffline(bare, element) {
    const key = bareJid(bare);
    if (!this.offline.has(key)) this.offline.set(key, []);
    const queue = this.offline.get(key);
    queue.push(element.clone());
    while (queue.length > 200) queue.shift();
  }
  flushOffline(session) {
    const queue = this.offline.get(session.bareJid) ?? [];
    if (queue.length === 0) return 0;
    this.offline.set(session.bareJid, []);
    for (const element of queue) session.send(element);
    return queue.length;
  }
  fsmFor(ownerBare, contactBare) {
    const item = this.rosterFor(ownerBare).get(contactBare);
    const fsm = PresenceSubscriptionFsm.fromRosterItem(item);
    fsm.pendingIn = this.pendingIn.has(`${ownerBare}|${contactBare}`);
    return fsm;
  }
  storeFsm(ownerBare, contactBare, fsm) {
    const roster = this.rosterFor(ownerBare);
    const existing = roster.get(contactBare);
    roster.set(contactBare, {
      name: existing?.name ?? "",
      groups: existing?.groups ?? [],
      subscription: fsm.subscription,
      ask: fsm.pendingOut ? "subscribe" : "",
    });
    const key = `${ownerBare}|${contactBare}`;
    if (fsm.pendingIn) this.pendingIn.add(key);
    else this.pendingIn.delete(key);
    this.pushRosterItem(ownerBare, contactBare);
  }
  pushRosterItem(ownerBare, contactBare, excludeSession = null) {
    const item = this.rosterFor(ownerBare).get(contactBare);
    if (!item) return;
    const push = makeIq({
      type: "set",
      id: nextStanzaId("roster-push"),
      to: ownerBare,
      payload: el("query", { xmlns: NS.roster }, [item.toElement()]),
    });
    for (const session of this.sessionsFor(ownerBare)) {
      if (session !== excludeSession) session.send(push.clone());
    }
  }
  discoInfoFor(targetJid, requesterBare) {
    const target = parseJid(targetJid || this.domain);
    const info = new DiscoInfo();
    if (target.bare === this.domain) {
      info.addIdentity("server", "im", this.serverName);
      for (const feature of [NS.discoInfo, NS.discoItems, NS.roster, NS.carbons, NS.mam, NS.ping, NS.vcard, NS.last, NS.version, NS.time, NS.caps, NS.register]) {
        info.addFeature(feature);
      }
      return info;
    }
    if (target.domain === this.mucDomain && target.local === "") {
      info.addIdentity("conference", "text", "Chatrooms");
      info.addFeature(NS.muc);
      info.addFeature(NS.discoInfo);
      info.addFeature(NS.discoItems);
      info.addFeature(NS.mam);
      return info;
    }
    if (target.domain === this.mucDomain) {
      const room = this.muc.getRoom(target.bare);
      if (!room) return null;
      const roomInfo = room.discoInfo();
      info.identities = roomInfo.identities;
      info.features = roomInfo.features;
      info.addFeature(NS.discoInfo);
      info.addFeature(NS.discoItems);
      return info;
    }
    if (target.bare === this.pubsubDomain) {
      info.addIdentity("pubsub", "service", "PubSub");
      info.addFeature(NS.pubsub);
      info.addFeature(NS.discoInfo);
      info.addFeature(NS.discoItems);
      return info;
    }
    if (target.bare === this.uploadDomain) {
      info.addIdentity("store", "file", "HTTP Upload");
      info.addFeature(NS.upload);
      info.addFeature(NS.discoInfo);
      return info;
    }
    if (target.domain === this.domain && target.local) {
      const clientInfo = defaultClientDisco("net7 client");
      return clientInfo;
    }
    void requesterBare;
    return null;
  }
  discoItemsFor(targetJid, node = "") {
    const target = parseJid(targetJid || this.domain);
    if (target.bare === this.domain) {
      return [
        { jid: this.mucDomain, name: "Chatrooms" },
        { jid: this.pubsubDomain, name: "PubSub" },
        { jid: this.uploadDomain, name: "HTTP Upload" },
      ];
    }
    if (target.bare === this.mucDomain) return this.muc.listRooms();
    if (target.domain === this.mucDomain && target.local) {
      const room = this.muc.getRoom(target.bare);
      if (!room) return null;
      return [...room.occupants.values()].map((occupant) => ({
        jid: occupant.roomJid(room.jid),
        name: occupant.nick,
      }));
    }
    if (target.bare === this.pubsubDomain) return this.pubsub.listNodes();
    void node;
    return [];
  }
}
export class ServerConnection {
  constructor(server, onData, id) {
    this.server = server;
    this.onData = onData;
    this.id = id;
    this.parser = new XmlStreamParser({ streamMode: true });
    this.state = "awaiting-stream";
    this.authenticatedUser = "";
    this.bareJid = "";
    this.fullJid = "";
    this.resource = "";
    this.presenceType = "unavailable";
    this.show = "";
    this.status = "";
    this.priority = 0;
    this.scramServer = null;
    this.closed = false;
    this.streamId = `stream-${id}-${Date.now().toString(36)}`;
    this.csiActive = true;
    this.joinedRooms = new Map();
  }
  send(element) {
    if (this.closed) return;
    const text = typeof element === "string" ? element : serializeXml(element);
    this.onData(text);
  }
  feed(chunk) {
    if (this.closed) return;
    let events;
    try {
      events = this.parser.feed(chunk);
    } catch (error) {
      this.send(streamErrorElement("bad-format", error.message));
      this.send(streamCloseXml());
      this.close();
      return;
    }
    for (const event of events) {
      if (this.closed) break;
      if (event.type === "stream-start") this.handleStreamStart(event.element);
      else if (event.type === "stream-end") this.handleStreamEnd();
      else if (event.type === "element") this.handleElement(event.element);
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.fullJid && this.server.sessions.get(this.fullJid) === this) {
      this.server.sessions.delete(this.fullJid);
      this.server.carbonEnabled.delete(this.fullJid);
      this.broadcastUnavailable();
      this.leaveAllRooms("connection closed");
      this.server.lastActivity.set(this.bareJid, new Date());
    }
  }
  handleStreamEnd() {
    this.send(streamCloseXml());
    this.close();
  }
  handleStreamStart(element) {
    const to = element.getAttr("to") ?? this.server.domain;
    if (parseJid(to).domain !== this.server.domain) {
      this.send(streamOpenElement({ from: this.server.domain, id: this.streamId }));
      this.send(streamErrorElement("host-unknown", `unknown host ${to}`));
      this.send(streamCloseXml());
      this.close();
      return;
    }
    this.send(streamOpenElement({ from: this.server.domain, id: this.streamId }));
    if (!this.authenticatedUser) {
      this.state = "awaiting-auth";
      const features = new StreamFeatures({
        startTls: true,
        mechanisms: ["SCRAM-SHA-1", "PLAIN"],
        register: undefined,
      });
      const featuresEl = features.toElement();
      if (this.server.allowRegistration) {
        featuresEl.append(el("register", { xmlns: "http://jabber.org/features/iq-register" }));
      }
      this.send(featuresEl);
    } else if (!this.fullJid) {
      this.state = "awaiting-bind";
      const features = new StreamFeatures({
        bind: true,
        session: true,
        sessionOptional: true,
        carbons: true,
        rosterVersioning: true,
        csi: true,
      });
      this.send(features.toElement());
    } else {
      this.state = "ready";
    }
  }
  handleElement(element) {
    if (element.local === "starttls") {
      this.send(this.server.tls.failureElement());
      return;
    }
    if (element.local === "auth") return this.handleAuth(element);
    if (element.local === "response") return this.handleSaslResponse(element);
    if (element.local === "active" || element.local === "inactive") {
      this.csiActive = element.local === "active";
      return;
    }
    if (element.local === "iq") return this.handleIq(element);
    if (!this.fullJid) {
      this.send(streamErrorElement("not-authorized", "stanza before bind"));
      return;
    }
    if (element.local === "message") return this.handleMessage(element);
    if (element.local === "presence") return this.handlePresence(element);
    this.send(streamErrorElement("unsupported-stanza-type", element.local));
  }
  handleAuth(element) {
    const mechanism = element.getAttr("mechanism") ?? "";
    const initial = element.text.trim();
    try {
      if (mechanism === "PLAIN") {
        const parsed = parsePlainResponse(initial);
        const user = this.server.users.get(parsed.authcid);
        if (!user || user.password !== parsed.password) {
          throw new SaslError("not-authorized", "bad credentials");
        }
        this.completeAuth(parsed.authcid);
        return;
      }
      if (mechanism === "SCRAM-SHA-1") {
        this.scramServer = new ScramSha1Server((username) => {
          const user = this.server.users.get(username);
          return user ? user.scram : null;
        });
        const challenge = this.scramServer.serverFirst(initial);
        this.state = "scram-challenge";
        this.send(saslChallengeElement(challenge));
        return;
      }
      throw new SaslError("invalid-mechanism", mechanism);
    } catch (error) {
      const condition = error.condition ?? "not-authorized";
      this.send(saslFailureElement(condition, error.message));
    }
  }
  handleSaslResponse(element) {
    if (!this.scramServer) {
      this.send(saslFailureElement("not-authorized", "no SCRAM in progress"));
      return;
    }
    try {
      const result = this.scramServer.verifyClientFinal(element.text.trim());
      this.scramServer = null;
      this.completeAuth(result.username, result.serverFinal);
    } catch (error) {
      this.scramServer = null;
      this.send(saslFailureElement(error.condition ?? "not-authorized", error.message));
    }
  }
  completeAuth(localpart, successData = "") {
    this.authenticatedUser = localpart;
    this.bareJid = `${localpart}@${this.server.domain}`;
    this.state = "authenticated";
    this.parser.reset();
    this.send(saslSuccessElement(successData));
  }
  handleIq(iq) {
    const payload = iq.elementChildren().find((child) => child.local !== "error") ?? null;
    const payloadNs = payload?.getAttr("xmlns") ?? payload?.ns ?? "";
    const type = iq.getAttr("type") ?? "";
    if (payloadNs === NS.bind) return this.handleBind(iq, payload);
    if (payloadNs === NS.session) {
      if (!this.fullJid) return this.send(iqError(iq, "not-authorized", "auth"));
      this.state = "ready";
      this.send(iqResult(iq, null, this.server.domain));
      this.server.flushOffline(this);
      return;
    }
    if (payloadNs === NS.register && !this.authenticatedUser) return this.handleRegister(iq, payload);
    if (!this.fullJid) return this.send(iqError(iq, "not-authorized", "auth"));
    iq.setAttr("from", this.fullJid);
    const to = iq.getAttr("to") ?? "";
    if ((type === "result" || type === "error") && to) {
      const target = parseJid(to);
      if (target.resource && this.server.sendToFull(target.full, iq)) return;
      if (this.server.deliverToBare(target.bare, iq).length > 0) return;
      return;
    }
    try {
      this.dispatchIq(iq, payload, payloadNs, type);
    } catch (error) {
      this.send(iqError(iq, error.condition ?? "internal-server-error", "wait", error.message));
    }
  }
  handleRegister(iq, payload) {
    const type = iq.getAttr("type");
    if (type === "get") {
      const query = el("query", { xmlns: NS.register }, [
        el("instructions", {}, "Choose a username and password"),
        el("username"),
        el("password"),
      ]);
      this.send(iqResult(iq, query, this.server.domain));
      return;
    }
    const username = payload.child("username")?.text ?? "";
    const password = payload.child("password")?.text ?? "";
    if (!username || !password) return this.send(iqError(iq, "bad-request", "modify"));
    if (this.server.hasUser(username)) return this.send(iqError(iq, "conflict", "cancel"));
    this.server.addUser(username, password);
    this.send(iqResult(iq, null, this.server.domain));
  }
  handleBind(iq, payload) {
    if (!this.authenticatedUser) return this.send(iqError(iq, "not-authorized", "auth"));
    let resource = payload.child("resource")?.text ?? "";
    if (!resource) resource = `net7-${this.id}-${Date.now().toString(36)}`;
    const full = `${this.bareJid}/${resource}`;
    const existing = this.server.sessions.get(full);
    if (existing && existing !== this) existing.close();
    this.resource = resource;
    this.fullJid = full;
    this.state = "bound";
    this.server.sessions.set(full, this);
    const result = el("iq", { type: "result", id: iq.getAttr("id") }, [
      el("bind", { xmlns: NS.bind }, [el("jid", {}, full)]),
    ]);
    this.send(result);
  }
  dispatchIq(iq, payload, payloadNs, type) {
    const to = iq.getAttr("to") ?? "";
    if (to) {
      const target = parseJid(to);
      const isComponent = [this.server.domain, this.server.mucDomain, this.server.pubsubDomain, this.server.uploadDomain].includes(target.bare) ||
        target.domain === this.server.mucDomain;
      const isSelf = target.bare === this.bareJid;
      if (!isComponent && !isSelf && target.domain === this.server.domain && target.local) {
        if (payloadNs === NS.vcard || payloadNs === NS.last) {
          return this.handleInfoIq(iq, payload, payloadNs);
        }
        if (target.resource && this.server.sendToFull(target.full, iq)) return;
        if (!target.resource && this.server.deliverToBare(target.bare, iq).length > 0) return;
        if (payloadNs === NS.discoInfo || payloadNs === NS.discoItems) {
          return this.handleDisco(iq, payload, payloadNs);
        }
        if (payloadNs === NS.vcard || payloadNs === NS.last) {
          return this.handleInfoIq(iq, payload, payloadNs);
        }
        return this.send(iqError(iq, "service-unavailable", "cancel", "recipient offline"));
      }
    }
    if (payloadNs === NS.roster) return this.handleRoster(iq, payload, type);
    if (payloadNs === NS.discoInfo || payloadNs === NS.discoItems) return this.handleDisco(iq, payload, payloadNs);
    if (payloadNs === NS.carbons) return this.handleCarbons(iq, payload);
    if (payloadNs === NS.mam) return this.handleMam(iq, payload, type);
    if (payloadNs === NS.pubsub || payloadNs === NS.pubsubOwner) return this.handlePubSub(iq, payload, type);
    if (payloadNs === NS.upload) return this.handleUpload(iq, payload);
    if (payloadNs === NS.mucAdmin || payloadNs === NS.mucOwner) return this.handleMucAdmin(iq, payload, payloadNs, type);
    if ([NS.ping, NS.last, NS.version, NS.time, NS.vcard].includes(payloadNs)) {
      return this.handleInfoIq(iq, payload, payloadNs);
    }
    if (payloadNs === NS.mucUnique) {
      const unique = el("unique", { xmlns: NS.mucUnique }, this.server.muc.uniqueRoomName());
      return this.send(iqResult(iq, unique, this.server.mucDomain));
    }
    this.send(iqError(iq, "feature-not-implemented", "cancel", payloadNs));
  }
  handleRoster(iq, payload, type) {
    const roster = this.server.rosterFor(this.bareJid);
    if (type === "get") {
      this.send(iqResult(iq, roster.toQueryElement(), this.bareJid));
      return;
    }
    if (type !== "set") return this.send(iqError(iq, "bad-request", "modify"));
    for (const itemEl of payload.childrenNamed("item")) {
      const contact = bareJid(itemEl.getAttr("jid"));
      if (itemEl.getAttr("subscription") === "remove") {
        const fsm = this.server.fsmFor(this.bareJid, contact);
        fsm.remove();
        roster.remove(contact);
        const mirror = this.server.fsmFor(contact, this.bareJid);
        mirror.remove();
        this.server.rosterFor(contact).remove(this.bareJid);
        this.server.pendingIn.delete(`${this.bareJid}|${contact}`);
        this.server.pendingIn.delete(`${contact}|${this.bareJid}`);
        for (const presenceType of ["unsubscribe", "unsubscribed"]) {
          this.server.sendToBare(contact, makePresence({ from: this.bareJid, to: contact, type: presenceType }));
        }
      } else {
        const existing = roster.get(contact);
        roster.set(contact, {
          name: itemEl.getAttr("name") ?? existing?.name ?? "",
          groups: itemEl.childrenNamed("group").map((group) => group.text),
          subscription: existing?.subscription ?? "none",
          ask: existing?.ask ?? "",
        });
      }
      this.server.pushRosterItem(this.bareJid, contact, this);
    }
    this.send(iqResult(iq, null, this.bareJid));
  }
  handleDisco(iq, payload, payloadNs) {
    const to = iq.getAttr("to") || this.server.domain;
    const node = payload.getAttr("node") ?? "";
    if (payloadNs === NS.discoInfo) {
      const info = this.server.discoInfoFor(to, this.bareJid);
      if (!info) return this.send(iqError(iq, "item-not-found", "cancel"));
      info.node = node;
      this.send(iqResult(iq, info.toElement(), to));
      return;
    }
    const items = this.server.discoItemsFor(to, node);
    if (!items) return this.send(iqError(iq, "item-not-found", "cancel"));
    this.send(iqResult(iq, discoItemsElement(items, node), to));
  }
  handleCarbons(iq, payload) {
    if (payload.local === "enable") this.server.carbonEnabled.add(this.fullJid);
    else if (payload.local === "disable") this.server.carbonEnabled.delete(this.fullJid);
    else return this.send(iqError(iq, "bad-request", "modify"));
    this.send(iqResult(iq, null, this.bareJid));
  }
  handleInfoIq(iq, payload, payloadNs) {
    const to = iq.getAttr("to") || this.server.domain;
    if (payloadNs === NS.ping) {
      this.send(iqResult(iq, null, to));
      return;
    }
    if (payloadNs === NS.last) {
      const targetBare = parseJid(to).bare;
      const sessions = this.server.sessionsFor(targetBare);
      let seconds = 0;
      let status = "";
      if (sessions.length > 0) {
        status = sessions[0].status;
      } else {
        const last = this.server.lastActivity.get(targetBare);
        seconds = last ? Math.floor((Date.now() - last.getTime()) / 1000) : 0;
      }
      this.send(iqResult(iq, lastActivityElement(seconds, status), to));
      return;
    }
    if (payloadNs === NS.version) {
      this.send(iqResult(iq, versionElement(this.server.serverName, this.server.version, "TempleOS-paw"), to));
      return;
    }
    if (payloadNs === NS.time) {
      this.send(iqResult(iq, entityTimeElement(new Date()), to));
      return;
    }
    if (payloadNs === NS.vcard) {
      const type = iq.getAttr("type");
      if (type === "set") {
        const card = VCard.fromElement(payload);
        this.server.vcards.set(this.bareJid, card);
        this.send(iqResult(iq, null, this.bareJid));
        return;
      }
      const targetBare = parseJid(to).bare;
      const card = this.server.vcards.get(targetBare) ?? new VCard({ jabberId: targetBare });
      this.send(iqResult(iq, card.toElement(), to));
    }
  }
  handleMam(iq, payload, type) {
    const to = iq.getAttr("to") ?? "";
    let archive;
    if (to && parseJid(to).domain === this.server.mucDomain) {
      const room = this.server.muc.getRoom(to);
      if (!room) return this.send(iqError(iq, "item-not-found", "cancel"));
      if (!room.occupantByJid(this.fullJid) && room.affiliationOf(this.bareJid) === "none") {
        return this.send(iqError(iq, "forbidden", "auth"));
      }
      archive = this.server.roomArchiveFor(room.jid);
    } else {
      archive = this.server.archiveFor(this.bareJid);
    }
    if (payload.local === "prefs") {
      if (type === "set") {
        const prefs = parseMamPrefs(payload);
        archive.setPreferences(prefs);
      }
      this.send(iqResult(iq, archive.preferencesElement(), this.bareJid));
      return;
    }
    if (payload.local !== "query") return this.send(iqError(iq, "bad-request", "modify"));
    const query = parseMamQuery(payload);
    const page = archive.query(query);
    for (const resultMessage of archive.resultMessages(query.queryId, page, this.fullJid)) {
      this.send(resultMessage);
    }
    this.send(iqResult(iq, archive.finElement(query.queryId, page), to || this.bareJid));
  }
  handlePubSub(iq, payload, type) {
    const action = payload.elementChildren()[0];
    if (!action) return this.send(iqError(iq, "bad-request", "modify"));
    const nodeId = action.getAttr("node") ?? "";
    try {
      if (action.local === "create") {
        const id = nodeId || `node-${Date.now().toString(36)}`;
        this.server.pubsub.createNode(id, this.bareJid);
        const created = el("pubsub", { xmlns: NS.pubsub }, [el("create", { node: id })]);
        this.send(iqResult(iq, created, this.server.pubsubDomain));
        return;
      }
      if (action.local === "delete") {
        this.server.pubsub.deleteNode(nodeId, this.bareJid);
        this.send(iqResult(iq, null, this.server.pubsubDomain));
        return;
      }
      let node = this.server.pubsub.getNode(nodeId);
      if (!node && action.local === "publish") {
        node = this.server.pubsub.createNode(nodeId, this.bareJid);
      }
      if (!node) return this.send(iqError(iq, "item-not-found", "cancel"));
      if (action.local === "subscribe") {
        const result = node.subscribe(this.bareJid);
        const subscription = el("subscription", {
          node: nodeId,
          jid: result.jid,
          subscription: result.subscription,
        });
        const reply = el("pubsub", { xmlns: NS.pubsub }, [subscription]);
        this.send(iqResult(iq, reply, this.server.pubsubDomain));
        return;
      }
      if (action.local === "unsubscribe") {
        node.unsubscribe(this.bareJid);
        this.send(iqResult(iq, null, this.server.pubsubDomain));
        return;
      }
      if (action.local === "publish") {
        const itemEl = action.child("item");
        const itemPayload = itemEl?.elementChildren()[0] ?? null;
        const item = node.publish(this.bareJid, itemEl?.getAttr("id") ?? "", itemPayload);
        const published = el("pubsub", { xmlns: NS.pubsub }, [
          el("publish", { node: nodeId }, [el("item", { id: item.id })]),
        ]);
        this.send(iqResult(iq, published, this.server.pubsubDomain));
        for (const subscriber of node.subscribers) {
          if (subscriber === this.bareJid) continue;
          const event = this.server.pubsub.eventMessage(node, item, this.server.pubsubDomain);
          event.setAttr("to", subscriber);
          this.server.sendToBare(subscriber, event);
        }
        return;
      }
      if (action.local === "items") {
        const max = Number.parseInt(action.getAttr("max_items") ?? "0", 10) || 0;
        const itemEls = node.listItems(max).map((item) => {
          return el("item", { id: item.id }, item.payload ? [item.payload.clone()] : []);
        });
        const reply = el("pubsub", { xmlns: NS.pubsub }, [
          el("items", { node: nodeId }, itemEls),
        ]);
        this.send(iqResult(iq, reply, this.server.pubsubDomain));
        return;
      }
      if (action.local === "retract") {
        const itemId = action.child("item")?.getAttr("id") ?? "";
        node.retract(this.bareJid, itemId);
        this.send(iqResult(iq, null, this.server.pubsubDomain));
        return;
      }
      if (action.local === "configure") {
        const form = action.child("x");
        if (type === "get" || !form) {
          const reply = el("pubsub", { xmlns: NS.pubsubOwner }, [
            el("configure", { node: nodeId }, [node.configForm()]),
          ]);
          this.send(iqResult(iq, reply, this.server.pubsubDomain));
        } else {
          node.applyConfig(form);
          this.send(iqResult(iq, null, this.server.pubsubDomain));
        }
        return;
      }
      this.send(iqError(iq, "feature-not-implemented", "cancel", action.local));
    } catch (error) {
      this.send(iqError(iq, "forbidden", "auth", error.message));
    }
  }
  handleUpload(iq, payload) {
    try {
      const slot = this.server.uploads.request(
        this.bareJid,
        payload.getAttr("filename") ?? "",
        Number.parseInt(payload.getAttr("size") ?? "0", 10),
        payload.getAttr("content-type") ?? "application/octet-stream",
      );
      this.send(iqResult(iq, uploadSlotElement(slot), this.server.uploadDomain));
    } catch (error) {
      const reply = iqError(iq, error.condition ?? "bad-request", "modify", error.message);
      if (error.maxSize) {
        reply.child("error")?.append(el("file-too-large", { xmlns: NS.upload }, [
          el("max-file-size", {}, String(error.maxSize)),
        ]));
      }
      this.send(reply);
    }
  }
  handleMucAdmin(iq, payload, payloadNs, type) {
    const to = iq.getAttr("to") ?? "";
    const room = this.server.muc.getRoom(to);
    if (!room) return this.send(iqError(iq, "item-not-found", "cancel"));
    try {
      if (payloadNs === NS.mucOwner && payload.child("destroy")) {
        const destroy = payload.child("destroy");
        const reason = destroy.child("reason")?.text ?? "";
        const occupants = [...room.occupants.values()];
        this.server.muc.destroyRoom(room.jid, this.bareJid, reason, destroy.getAttr("jid") ?? "");
        for (const occupant of occupants) {
          const presence = room.presenceFor(occupant, { type: "unavailable", statusCodes: [110] });
          presence.child("x", NS.mucUser)?.append(el("destroy", {}, reason ? [el("reason", {}, reason)] : []));
          this.server.sendToFull(occupant.realJid, presence);
        }
        this.send(iqResult(iq, null, room.jid));
        return;
      }
      if (payloadNs === NS.mucOwner && payload.child("x")) {
        if (type === "get") {
          const query = el("query", { xmlns: NS.mucOwner }, [room.configForm()]);
          this.send(iqResult(iq, query, room.jid));
        } else {
          room.applyConfig(payload.child("x"), this.bareJid);
          this.send(iqResult(iq, null, room.jid));
        }
        return;
      }
      const item = payload.child("item");
      if (!item) {
        const affiliation = payload.child("query")?.getAttr("affiliation");
        void affiliation;
        const items = [...room.affiliations.entries()].map(([jid, aff]) => {
          return el("item", { jid, affiliation: aff });
        });
        this.send(iqResult(iq, el("query", { xmlns: payloadNs }, items), room.jid));
        return;
      }
      const actorOccupant = room.occupantByJid(this.fullJid);
      if (item.getAttr("role")) {
        if (!actorOccupant) throw new MucError("forbidden", "not in room");
        const result = room.setRole(
          actorOccupant.nick,
          item.getAttr("nick"),
          item.getAttr("role"),
          item.child("reason")?.text ?? "",
        );
        this.broadcastMucPresence(room, result.occupant, {
          type: result.kicked ? "unavailable" : undefined,
          statusCodes: result.statusCodes,
          reason: result.reason,
          actorNick: actorOccupant.nick,
        });
        this.send(iqResult(iq, null, room.jid));
        return;
      }
      if (item.getAttr("affiliation")) {
        const affected = room.setAffiliation(
          this.bareJid,
          item.getAttr("jid"),
          item.getAttr("affiliation"),
          item.child("reason")?.text ?? "",
        );
        for (const entry of affected) {
          this.broadcastMucPresence(room, entry.occupant, {
            type: entry.removed ? "unavailable" : undefined,
            statusCodes: entry.statusCodes,
            reason: entry.reason,
          });
        }
        this.send(iqResult(iq, null, room.jid));
        return;
      }
      this.send(iqError(iq, "bad-request", "modify"));
    } catch (error) {
      this.send(iqError(iq, error.condition ?? "forbidden", "auth", error.message));
    }
  }
  handlePresence(presence) {
    const parsed = parsePresence(presence);
    const to = presence.getAttr("to") ?? "";
    presence.setAttr("from", this.fullJid);
    if (to && parseJid(to).domain === this.server.mucDomain) {
      return this.handleMucPresence(presence, parsed);
    }
    if (["subscribe", "subscribed", "unsubscribe", "unsubscribed", "probe"].includes(parsed.type)) {
      return this.handleSubscriptionPresence(presence, parsed);
    }
    if (to && parseJid(to).bare !== this.bareJid) {
      const target = parseJid(to);
      if (target.resource) this.server.sendToFull(target.full, presence);
      else this.server.sendToBare(target.bare, presence);
      return;
    }
    this.presenceType = parsed.type === "unavailable" ? "unavailable" : "available";
    this.show = parsed.show;
    this.status = parsed.status;
    this.priority = Math.max(-128, Math.min(127, parsed.priority));
    this.server.lastActivity.set(this.bareJid, new Date());
    const broadcast = presence.clone();
    broadcast.setAttr("from", this.fullJid);
    broadcast.removeAttr("to");
    for (const item of this.server.rosterFor(this.bareJid).list()) {
      if (item.subscription === "from" || item.subscription === "both") {
        const copy = broadcast.clone();
        copy.setAttr("to", item.jid);
        this.server.sendToBare(item.jid, copy);
      }
    }
    for (const session of this.server.sessionsFor(this.bareJid)) {
      if (session !== this) session.send(broadcast.clone());
    }
    if (this.presenceType === "available") this.server.flushOffline(this);
  }
  handleSubscriptionPresence(presence, parsed) {
    const contact = bareJid(presence.getAttr("to") ?? "");
    if (!contact) return;
    const myFsm = this.server.fsmFor(this.bareJid, contact);
    const theirFsm = this.server.fsmFor(contact, this.bareJid);
    if (parsed.type === "subscribe") {
      myFsm.sendSubscribe();
      theirFsm.receiveSubscribe();
    } else if (parsed.type === "subscribed") {
      myFsm.sendSubscribed();
      theirFsm.receiveSubscribed();
    } else if (parsed.type === "unsubscribe") {
      myFsm.sendUnsubscribe();
      theirFsm.receiveUnsubscribe();
    } else if (parsed.type === "unsubscribed") {
      myFsm.sendUnsubscribed();
      theirFsm.receiveUnsubscribed();
    } else if (parsed.type === "probe") {
      if (theirFsm.theyCanSeeMyPresence || myFsm.canSeeTheirPresence) {
        for (const session of this.server.sessionsFor(contact)) {
          this.send(session.presenceElement(this.fullJid));
        }
      }
      return;
    }
    this.server.storeFsm(this.bareJid, contact, myFsm);
    this.server.storeFsm(contact, this.bareJid, theirFsm);
    const forwarded = presence.clone();
    forwarded.setAttr("from", this.bareJid);
    forwarded.setAttr("to", contact);
    this.server.sendToBare(contact, forwarded);
    if (parsed.type === "subscribed") {
      for (const session of this.server.sessionsFor(this.bareJid)) {
        const copy = session.presenceElement(contact);
        this.server.sendToBare(contact, copy);
      }
    }
    if (parsed.type === "unsubscribed" || parsed.type === "unsubscribe") {
      const unavailable = makePresence({ from: this.bareJid, to: contact, type: "unavailable" });
      this.server.sendToBare(contact, unavailable);
    }
  }
  presenceElement(to = "") {
    const options = { from: this.fullJid, priority: this.priority };
    if (to) options.to = to;
    if (this.presenceType === "unavailable") options.type = "unavailable";
    if (this.show) options.show = this.show;
    if (this.status) options.status = this.status;
    return makePresence(options);
  }
  broadcastUnavailable() {
    if (!this.bareJid) return;
    const unavailable = makePresence({ from: this.fullJid, type: "unavailable" });
    for (const item of this.server.rosterFor(this.bareJid).list()) {
      if (item.subscription === "from" || item.subscription === "both") {
        const copy = unavailable.clone();
        copy.setAttr("to", item.jid);
        this.server.sendToBare(item.jid, copy);
      }
    }
  }
  handleMucPresence(presence, parsed) {
    const target = parseJid(presence.getAttr("to"));
    const nick = target.resource;
    const room = this.server.muc.getOrCreate(target.local);
    if (!nick) {
      this.send(messageError(presence, "jid-malformed", "modify", "nick required"));
      return;
    }
    if (parsed.type === "unavailable") {
      const existing = room.occupantByNick(nick);
      if (existing && existing.realJid === this.fullJid) {
        room.leave(nick, parsed.status);
        this.joinedRooms.delete(room.jid);
        this.broadcastMucPresence(room, existing, {
          type: "unavailable",
          statusCodes: [110],
          status: parsed.status,
        });
      }
      return;
    }
    const x = presence.child("x", NS.muc);
    const password = x?.child("password")?.text ?? "";
    const currentOccupant = room.occupantByJid(this.fullJid);
    try {
      if (currentOccupant && currentOccupant.nick !== nick) {
        const oldNick = currentOccupant.nick;
        const renamed = room.changeNick(oldNick, nick);
        this.joinedRooms.set(room.jid, nick);
        const oldPresence = room.presenceFor({ ...renamed, nick: oldNick, roomJid: (bare) => `${bare}/${oldNick}` }, {
          type: "unavailable",
          statusCodes: [303],
        });
        oldPresence.child("x", NS.mucUser)?.child("item")?.setAttr("nick", nick);
        for (const occupant of room.occupants.values()) {
          this.server.sendToFull(occupant.realJid, oldPresence.clone());
        }
        this.broadcastMucPresence(room, renamed, { statusCodes: [110] });
        return;
      }
      if (currentOccupant && currentOccupant.nick === nick) {
        currentOccupant.show = parsed.show;
        currentOccupant.status = parsed.status;
        this.broadcastMucPresence(room, currentOccupant, {});
        return;
      }
      const { occupant, created, statusCodes } = room.join(this.fullJid, nick, {
        password,
        show: parsed.show,
        status: parsed.status,
      });
      this.joinedRooms.set(room.jid, nick);
      for (const other of room.occupants.values()) {
        if (other.nick === nick) continue;
        this.send(room.presenceFor(other, { to: this.fullJid }));
      }
      this.send(room.presenceFor(occupant, { to: this.fullJid, statusCodes }));
      if (room.topic) {
        const topicMessage = room.topicMessage();
        topicMessage.setAttr("to", this.fullJid);
        this.send(topicMessage);
      }
      const maxStanzas = Number.parseInt(x?.child("history")?.getAttr("maxstanzas") ?? "20", 10);
      for (const historyMessage of room.historyMessages(maxStanzas)) {
        historyMessage.setAttr("to", this.fullJid);
        this.send(historyMessage);
      }
      for (const other of room.occupants.values()) {
        if (other.nick === nick) continue;
        this.server.sendToFull(other.realJid, room.presenceFor(occupant, { to: other.realJid }));
      }
      void created;
    } catch (error) {
      const reply = makePresence({
        from: target.full,
        to: this.fullJid,
        type: "error",
        children: [el("error", { type: "auth" }, [el(error.condition ?? "forbidden", { xmlns: NS.stanzas })])],
      });
      this.send(reply);
    }
  }
  broadcastMucPresence(room, occupant, options) {
    const recipients = new Set([...room.occupants.values()].map((o) => o.realJid));
    recipients.add(occupant.realJid);
    for (const realJid of recipients) {
      const codes = realJid === occupant.realJid ? options.statusCodes ?? [] : (options.statusCodes ?? []).filter((c) => c !== 110);
      const presence = room.presenceFor(occupant, { ...options, to: realJid, statusCodes: codes });
      this.server.sendToFull(realJid, presence);
    }
    if (options.type === "unavailable") {
      const session = this.server.sessionFor(occupant.realJid);
      session?.joinedRooms.delete(room.jid);
    }
  }
  leaveAllRooms(status) {
    for (const [roomJid, nick] of [...this.joinedRooms.entries()]) {
      const room = this.server.muc.getRoom(roomJid);
      if (!room) continue;
      const occupant = room.occupantByNick(nick);
      if (occupant) {
        room.leave(nick, status);
        this.broadcastMucPresence(room, occupant, { type: "unavailable", status });
      }
    }
    this.joinedRooms.clear();
  }
  handleMessage(message) {
    const to = message.getAttr("to") ?? "";
    if (!to) return this.send(messageError(message, "bad-request", "modify", "missing to"));
    const target = parseJid(to);
    const type = message.getAttr("type") ?? "normal";
    message.setAttr("from", this.fullJid);
    if (!message.getAttr("id")) message.setAttr("id", nextStanzaId("msg"));
    if (target.domain === this.server.mucDomain) return this.handleMucMessage(message, target, type);
    if (target.domain !== this.server.domain || !target.local) {
      return this.send(messageError(message, "service-unavailable", "cancel", "remote routing not implemented"));
    }
    if (!this.server.hasUser(target.local)) {
      return this.send(messageError(message, "service-unavailable", "cancel", "no such user"));
    }
    const recipientBare = target.bare;
    const isError = type === "error";
    if (!isError && message.child("body")) {
      const senderArchive = this.server.archiveFor(this.bareJid);
      if (senderArchive.shouldArchive(message, recipientBare)) {
        senderArchive.store(message, { withJid: recipientBare });
      }
      const recipientArchive = this.server.archiveFor(recipientBare);
      if (recipientBare !== this.bareJid && recipientArchive.shouldArchive(message, this.bareJid)) {
        recipientArchive.store(message, { withJid: this.bareJid });
      }
    }
    let delivered = [];
    if (target.resource) {
      if (this.server.sendToFull(target.full, message.clone())) {
        delivered = [this.server.sessionFor(target.full)];
      }
    } else {
      delivered = this.server.deliverToBare(recipientBare, message);
    }
    if (delivered.length === 0) {
      if (["chat", "normal", "headline"].includes(type) && !target.resource) {
        this.server.queueOffline(recipientBare, message);
      } else if (!isError) {
        this.send(messageError(message, "service-unavailable", "cancel", "recipient offline"));
        return;
      }
    }
    if (!isError && type !== "groupchat") {
      const deliveredIds = new Set(delivered.map((session) => session.fullJid));
      this.server.carbonCopies(this.bareJid, message, "sent", new Set([this.fullJid]));
      if (recipientBare !== this.bareJid) {
        this.server.carbonCopies(recipientBare, message, "received", deliveredIds);
      }
    }
    this.server.lastActivity.set(this.bareJid, new Date());
  }
  handleMucMessage(message, target, type) {
    const room = this.server.muc.getRoom(target.bare);
    if (!room) return this.send(messageError(message, "item-not-found", "cancel", "no such room"));
    const sender = room.occupantByJid(this.fullJid);
    if (!sender) return this.send(messageError(message, "not-acceptable", "modify", "not in room"));
    if (target.resource) {
      const recipient = room.occupantByNick(target.resource);
      if (!recipient) return this.send(messageError(message, "item-not-found", "cancel", "no such nick"));
      const copy = message.clone();
      copy.setAttr("from", `${room.jid}/${sender.nick}`);
      copy.setAttr("to", recipient.realJid);
      copy.setAttr("type", "chat");
      copy.append(el("x", { xmlns: NS.mucUser }));
      this.server.sendToFull(recipient.realJid, copy);
      return;
    }
    if (message.child("subject") && !message.child("body")) {
      try {
        const topicMessage = room.setTopic(sender.nick, message.child("subject").text);
        for (const occupant of room.occupants.values()) {
          const copy = topicMessage.clone();
          copy.setAttr("to", occupant.realJid);
          this.server.sendToFull(occupant.realJid, copy);
        }
      } catch (error) {
        this.send(messageError(message, error.condition ?? "forbidden", "auth", error.message));
      }
      return;
    }
    if (type !== "groupchat") {
      return this.send(messageError(message, "bad-request", "modify", "groupchat type required"));
    }
    if (!room.canSpeak(sender.nick)) {
      return this.send(messageError(message, "forbidden", "auth", "visitor cannot speak"));
    }
    const reflected = message.clone();
    reflected.setAttr("from", `${room.jid}/${sender.nick}`);
    reflected.removeAttr("to");
    room.addHistory(reflected);
    this.server.roomArchiveFor(room.jid).store(reflected, { withJid: room.jid });
    for (const occupant of room.occupants.values()) {
      const copy = reflected.clone();
      copy.setAttr("to", occupant.realJid);
      this.server.sendToFull(occupant.realJid, copy);
    }
  }
}
export { parseMucUserPresence };
