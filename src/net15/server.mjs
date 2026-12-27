import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
import { Jid, bareJid, generateResource } from "./jid.mjs";
import {
  buildIq,
  buildMessage,
  buildPresence,
  buildTimeResult,
  buildVersionResult,
  iqError,
  iqResult,
  parseIq,
  parseMessage,
  parsePresence,
} from "./stanza.mjs";
import {
  XmppStreamParser,
  buildBindFeature,
  buildCsiFeature,
  buildMechanismsFeature,
  buildSessionFeature,
  buildSmFeature,
  buildStreamClose,
  buildStreamError,
  buildStreamFeatures,
  buildStreamOpen,
} from "./stream.mjs";
import { SaslServerSession, buildFailure } from "./sasl.mjs";
import { Roster, RosterItem } from "./roster-presence.mjs";
import { DiscoInfo, DiscoRegistry, buildDiscoItemsResult, serverDiscoInfo } from "./disco-caps.mjs";
import { MucService, parseMucPresence } from "./muc.mjs";
import { MamArchive, parseMamQuery, runMamQuery, buildMamMetadataResult } from "./mam.mjs";
import { CarbonsManager, PubSubItem, PubSubService, isCarbonsDisable, isCarbonsEnable } from "./carbons-pubsub.mjs";
import { buildForm, buildRsm, parseRsm, rsmResultElement } from "./forms.mjs";
import { StanzaError, buildErrorElement } from "./errors.mjs";
export class XmppServer {
  constructor(options = {}) {
    this.domain = options.domain ?? "paw.example";
    this.conferenceDomain = options.conferenceDomain ?? "conference." + this.domain;
    this.pubsubDomain = options.pubsubDomain ?? "pubsub." + this.domain;
    this.uploadDomain = options.uploadDomain ?? "upload." + this.domain;
    this.accounts = new Map();
    this.sessions = new Set();
    this.muc = new MucService(this.conferenceDomain);
    this.pubsub = new PubSubService(this.pubsubDomain);
    this.carbons = new CarbonsManager();
    this.mechanisms = options.mechanisms ?? ["SCRAM-SHA-256", "SCRAM-SHA-1", "PLAIN", "ANONYMOUS"];
    this.allowAnonymous = options.allowAnonymous ?? false;
    this.allowRegistration = options.allowRegistration ?? false;
    this.serverName = options.name ?? "TempleOS-paw XMPP";
    this.version = options.version ?? "22.0";
    this.startedAt = Date.now();
    this.disco = new DiscoRegistry();
    this.disco.register(this.domain, null, serverDiscoInfo(this.domain, { name: this.serverName }), [
      { jid: this.conferenceDomain, name: "Chatrooms" },
      { jid: this.pubsubDomain, name: "Publish-Subscribe" },
      { jid: this.uploadDomain, name: "HTTP Upload" },
    ]);
    this.disco.register(this.conferenceDomain, null, new DiscoInfo({
      identities: [{ category: "conference", type: "text", name: "Chatrooms" }],
      features: [NS.DISCO_INFO, NS.DISCO_ITEMS, NS.MUC, NS.MAM, NS.PING],
    }), []);
    this.disco.register(this.pubsubDomain, null, new DiscoInfo({
      identities: [{ category: "pubsub", type: "service", name: "Publish-Subscribe" }],
      features: [NS.DISCO_INFO, NS.DISCO_ITEMS, NS.PUBSUB, NS.PING],
    }), []);
  }
  addAccount(username, password, options = {}) {
    const local = String(username).toLowerCase();
    const bare = local + "@" + this.domain;
    const account = {
      username: local,
      password,
      bare,
      roster: new Roster(bare),
      archive: new MamArchive(bare),
      offline: [],
      blocked: new Set(),
      vcard: options.vcard ?? { FN: local },
      lastActivity: Date.now(),
      pep: new PubSubService(bare),
    };
    this.accounts.set(local, account);
    return account;
  }
  accountForBare(bare) {
    const parsed = Jid.tryParse(bare);
    if (!parsed || parsed.domain !== this.domain || !parsed.local) {
      return null;
    }
    return this.accounts.get(parsed.local) ?? null;
  }
  attach(transport) {
    const session = new ServerSession(this, transport);
    this.sessions.add(session);
    return session;
  }
  sessionsFor(bare) {
    const target = bareJid(bare);
    return [...this.sessions].filter((session) => session.bareJid === target && session.state === "ready");
  }
  sessionForFull(full) {
    return [...this.sessions].find((session) => session.fullJid === full && session.state === "ready") ?? null;
  }
  deliverToBare(bare, element, options = {}) {
    const sessions = this.sessionsFor(bare);
    let delivered = 0;
    for (const session of sessions) {
      if (options.exclude && session === options.exclude) continue;
      session.send(element.clone());
      delivered += 1;
    }
    return delivered;
  }
  deliverToFull(full, element) {
    const session = this.sessionForFull(full);
    if (!session) return 0;
    session.send(element.clone());
    return 1;
  }
  routeMessage(fromSession, element) {
    const message = parseMessage(element);
    const to = message.to;
    if (!to) {
      fromSession.send(iqErrorLike(element, "jid-malformed"));
      return { delivered: 0 };
    }
    const parsedTo = Jid.tryParse(to);
    if (!parsedTo) {
      fromSession.send(errorBounce(element, "jid-malformed", this.domain));
      return { delivered: 0 };
    }
    const stamped = element.clone();
    stamped.setAttr("from", fromSession.fullJid);
    if (!stamped.getAttr("id")) {
      stamped.setAttr("id", "srv-" + Math.random().toString(36).slice(2, 10));
    }
    if (parsedTo.domain === this.conferenceDomain) {
      return this.routeMucMessage(fromSession, stamped, parsedTo);
    }
    const recipientAccount = this.accountForBare(parsedTo.bare);
    if (parsedTo.domain === this.domain && !recipientAccount) {
      fromSession.send(errorBounce(stamped, "service-unavailable", this.domain));
      return { delivered: 0, bounced: true };
    }
    if (recipientAccount && recipientAccount.blocked.has(fromSession.bareJid)) {
      return { delivered: 0, blocked: true };
    }
    const senderAccount = fromSession.account;
    if (senderAccount) {
      senderAccount.archive.archive(stamped);
      senderAccount.lastActivity = Date.now();
    }
    if (recipientAccount) {
      recipientAccount.archive.archive(stamped);
    }
    let delivered = 0;
    if (parsedTo.isFull) {
      delivered = this.deliverToFull(parsedTo.full, stamped);
    } else {
      delivered = this.deliverToBare(parsedTo.bare, stamped);
    }
    if (delivered === 0 && recipientAccount && message.type !== "error") {
      const offlineCopy = stamped.clone();
      offlineCopy.append(el("delay", {
        xmlns: NS.DELAY,
        stamp: new Date().toISOString(),
        from: this.domain,
      }));
      recipientAccount.offline.push(offlineCopy);
    }
    const carbons = this.carbons.fanOut(stamped, "sent", fromSession.bareJid, fromSession.fullJid);
    for (const carbon of carbons) {
      this.deliverToFull(carbon.to, carbon.element);
    }
    if (recipientAccount) {
      const receivedCarbons = this.carbons.fanOut(stamped, "received", parsedTo.bare, null);
      const deliveredFulls = new Set(this.sessionsFor(parsedTo.bare).map((session) => session.fullJid));
      for (const carbon of receivedCarbons) {
        if (!deliveredFulls.has(carbon.to) || parsedTo.isFull) {
          this.deliverToFull(carbon.to, carbon.element);
        }
      }
    }
    return { delivered, offline: delivered === 0 };
  }
  routeMucMessage(fromSession, element, parsedTo) {
    const room = this.muc.getRoom(parsedTo.bare);
    if (!room) {
      fromSession.send(errorBounce(element, "item-not-found", this.conferenceDomain));
      return { delivered: 0 };
    }
    const message = parseMessage(element);
    const occupant = room.occupantByJid(fromSession.fullJid) ?? room.occupantByJid(fromSession.bareJid);
    if (!occupant) {
      fromSession.send(errorBounce(element, "not-acceptable", this.conferenceDomain));
      return { delivered: 0 };
    }
    if (parsedTo.isFull) {
      const targetNick = parsedTo.resource;
      const target = room.occupants.get(targetNick);
      if (!target) {
        fromSession.send(errorBounce(element, "item-not-found", this.conferenceDomain));
        return { delivered: 0 };
      }
      if (!room.config.allowPrivateMessages) {
        fromSession.send(errorBounce(element, "forbidden", this.conferenceDomain));
        return { delivered: 0 };
      }
      const privateMessage = element.clone();
      privateMessage.setAttr("from", room.jid + "/" + occupant.nick);
      privateMessage.setAttr("to", target.jid);
      const delivered = this.deliverToFull(target.jid, privateMessage) ||
        this.deliverToBare(bareJid(target.jid), privateMessage);
      return { delivered, private: true };
    }
    if (message.subject && !message.body) {
      try {
        room.setSubject(occupant.nick, message.subject);
      } catch (error) {
        fromSession.send(errorBounce(element, error.condition ?? "forbidden", this.conferenceDomain));
        return { delivered: 0 };
      }
      const subjectMessage = room.subjectMessage();
      let delivered = 0;
      for (const member of room.occupants.values()) {
        const copy = subjectMessage.clone();
        copy.setAttr("to", member.jid);
        delivered += this.deliverToFull(member.jid, copy) || this.deliverToBare(bareJid(member.jid), copy);
      }
      return { delivered, subject: true };
    }
    const invite = element.child("x", NS.MUC_USER);
    if (invite && invite.child("invite")) {
      const inviteElement = invite.child("invite");
      const invitee = inviteElement.getAttr("to");
      const mediated = buildMessage({
        from: room.jid,
        to: invitee,
        type: "normal",
        children: [el("x", { xmlns: NS.MUC_USER }, [
          el("invite", { from: fromSession.bareJid }, inviteElement.children.map((child) => child.clone())),
        ])],
      });
      const delivered = this.deliverToBare(invitee, mediated);
      return { delivered, invite: true };
    }
    let entry;
    try {
      entry = room.postMessage(occupant.nick, message.body ?? "", { id: message.id, subject: message.subject });
    } catch (error) {
      fromSession.send(errorBounce(element, error.condition ?? "forbidden", this.conferenceDomain));
      return { delivered: 0 };
    }
    const reflected = buildMessage({
      from: room.jid + "/" + occupant.nick,
      type: "groupchat",
      body: entry.body,
      subject: entry.subject,
      id: entry.id,
      children: element.children.filter((child) => child.name !== "body" && child.name !== "subject")
        .map((child) => child.clone()),
    });
    let delivered = 0;
    for (const member of room.occupants.values()) {
      const copy = reflected.clone();
      copy.setAttr("to", member.jid);
      delivered += this.deliverToFull(member.jid, copy) || this.deliverToBare(bareJid(member.jid), copy);
    }
    return { delivered, entry };
  }
  broadcastPresence(fromSession, element) {
    const presence = parsePresence(element);
    const account = fromSession.account;
    if (!account) return 0;
    let delivered = 0;
    const targets = new Set();
    for (const item of account.roster.subscribers()) {
      targets.add(item.jid);
    }
    targets.add(fromSession.bareJid);
    for (const target of targets) {
      for (const session of this.sessionsFor(target)) {
        if (session === fromSession) continue;
        const copy = element.clone();
        copy.setAttr("from", fromSession.fullJid);
        copy.setAttr("to", session.fullJid);
        session.send(copy);
        delivered += 1;
      }
    }
    return delivered;
  }
  sendContactPresences(session) {
    const account = session.account;
    if (!account) return 0;
    let sent = 0;
    for (const item of account.roster.subscriptions()) {
      for (const contactSession of this.sessionsFor(item.jid)) {
        if (contactSession.presenceElement) {
          const copy = contactSession.presenceElement.clone();
          copy.setAttr("from", contactSession.fullJid);
          copy.setAttr("to", session.fullJid);
          session.send(copy);
          sent += 1;
        }
      }
    }
    return sent;
  }
  pushRoster(account, item) {
    const push = buildIq({
      type: "set",
      from: this.domain,
      id: "push-" + Math.random().toString(36).slice(2, 10),
      children: [el("query", { xmlns: NS.ROSTER, ver: account.roster.versionHash() }, [item.toElement()])],
    });
    return this.deliverToBare(account.bare, push);
  }
}
export function errorBounce(element, condition, from) {
  const copy = element.clone();
  const originalFrom = copy.getAttr("from");
  copy.setAttr("from", from ?? copy.getAttr("to"));
  if (originalFrom) copy.setAttr("to", originalFrom);
  copy.setAttr("type", "error");
  copy.append(buildErrorElement(condition));
  return copy;
}
function iqErrorLike(element, condition) {
  return errorBounce(element, condition, null);
}
export class ServerSession {
  constructor(server, transport) {
    this.server = server;
    this.transport = transport;
    this.state = "await-stream";
    this.user = null;
    this.account = null;
    this.resource = null;
    this.presenceElement = null;
    this.sasl = null;
    this.streamId = "stream-" + Math.random().toString(36).slice(2, 12);
    this.mucRooms = new Map();
    this.resetParser();
    transport.onData = (data) => this.receive(data);
    transport.onClose = () => this.handleClose();
  }
  resetParser() {
    this.parser = new XmppStreamParser({
      onStreamOpen: (element) => this.handleStreamOpen(element),
      onStreamClose: () => this.handleStreamClose(),
      onElement: (element) => this.handleElement(element),
    });
  }
  get bareJid() {
    return this.user ? this.user + "@" + this.server.domain : null;
  }
  get fullJid() {
    if (!this.bareJid) return null;
    return this.resource ? this.bareJid + "/" + this.resource : this.bareJid;
  }
  receive(data) {
    try {
      this.parser.push(data);
    } catch (error) {
      this.send(buildStreamError("not-well-formed", { text: error.message }));
      this.sendRaw(buildStreamClose());
      this.transport.close();
    }
  }
  sendRaw(text) {
    this.transport.send(text);
  }
  send(element) {
    if (typeof element === "string") {
      this.transport.send(element);
    } else {
      this.transport.send(element.toXml());
    }
  }
  handleStreamOpen(element) {
    const to = element.getAttr("to");
    if (to && to !== this.server.domain) {
      this.send(buildStreamError("host-unknown", { text: "unknown host " + to }));
      this.sendRaw(buildStreamClose());
      return;
    }
    this.sendRaw(buildStreamOpen({
      from: this.server.domain,
      id: this.streamId,
      xmlns: NS.CLIENT,
    }));
    if (this.state === "await-stream" || this.state === "await-auth") {
      this.state = "await-auth";
      const features = [buildMechanismsFeature(this.server.mechanisms)];
      if (this.server.allowRegistration) {
        features.push(el("register", { xmlns: "http://jabber.org/features/iq-register" }));
      }
      this.send(buildStreamFeatures(features));
    } else if (this.state === "await-stream-restart" || this.state === "await-bind") {
      this.state = "await-bind";
      this.send(buildStreamFeatures([
        buildBindFeature(),
        buildSessionFeature(true),
        buildSmFeature(),
        buildCsiFeature(),
        el("ver", { xmlns: "urn:xmpp:features:rosterver" }),
      ]));
    }
  }
  handleStreamClose() {
    this.cleanupPresence();
    this.sendRaw(buildStreamClose());
  }
  handleClose() {
    this.cleanupPresence();
    this.server.sessions.delete(this);
  }
  cleanupPresence() {
    if (this.state !== "ready" || !this.fullJid) {
      return;
    }
    for (const [roomJid, nick] of [...this.mucRooms.entries()]) {
      this.leaveMucRoom(roomJid, nick, "disconnected");
    }
    if (this.presenceElement) {
      const unavailable = buildPresence({ type: "unavailable" });
      this.server.broadcastPresence(this, unavailable);
      this.presenceElement = null;
    }
    this.server.carbons.disable(this.fullJid);
  }
  handleElement(element) {
    if (this.state === "await-auth") {
      if (element.name === "auth") return this.handleAuth(element);
      if (element.name === "iq") return this.handlePreAuthIq(element);
      this.send(buildFailure("malformed-request"));
      return;
    }
    if (this.state === "awaiting-sasl-response") {
      if (element.name === "response") return this.handleSaslResponse(element);
      if (element.name === "abort") {
        const result = this.sasl.handleAbort();
        this.state = "await-auth";
        this.send(result.element);
        return;
      }
      this.send(buildFailure("malformed-request"));
      return;
    }
    if (this.state === "await-bind" || this.state === "await-stream-restart") {
      if (element.name === "iq") return this.handleBindIq(element);
      this.send(buildStreamError("not-authorized"));
      return;
    }
    if (this.state === "ready") {
      if (element.name === "iq") return this.handleIq(element);
      if (element.name === "message") return this.server.routeMessage(this, element);
      if (element.name === "presence") return this.handlePresence(element);
      if (element.name === "enable" && element.xmlns === NS.SM) {
        this.send(el("enabled", { xmlns: NS.SM, id: this.streamId, resume: "true", max: "300" }));
        return;
      }
      if (element.name === "r" && element.xmlns === NS.SM) {
        this.send(el("a", { xmlns: NS.SM, h: "0" }));
        return;
      }
      if (element.name === "active" || element.name === "inactive") {
        return;
      }
      return;
    }
  }
  handlePreAuthIq(element) {
    const iq = parseIq(element);
    if (iq.payloadXmlns === NS.REGISTER && this.server.allowRegistration) {
      const query = iq.payload;
      const username = query.childText("username");
      const password = query.childText("password");
      if (iq.type === "get") {
        this.send(iqResult(element, el("query", { xmlns: NS.REGISTER }, [
          el("instructions", {}, [], "Choose a username and password"),
          el("username"),
          el("password"),
        ])));
        return;
      }
      if (iq.type === "set" && username && password) {
        if (this.server.accounts.has(username.toLowerCase())) {
          this.send(iqError(element, "conflict"));
          return;
        }
        this.server.addAccount(username, password);
        this.send(iqResult(element));
        return;
      }
    }
    this.send(iqError(element, "not-authorized"));
  }
  handleAuth(element) {
    this.sasl = new SaslServerSession({
      accounts: this.server.accounts,
      mechanisms: this.server.mechanisms,
      allowAnonymous: this.server.allowAnonymous,
    });
    const result = this.sasl.handleAuth(element);
    if (result.done) {
      this.finishAuth(result.user, result.element);
    } else if (result.element.name === "challenge") {
      this.state = "awaiting-sasl-response";
      this.send(result.element);
    } else {
      this.send(result.element);
    }
  }
  handleSaslResponse(element) {
    const result = this.sasl.handleResponse(element);
    if (result.done) {
      this.finishAuth(result.user, result.element);
    } else {
      this.state = "await-auth";
      this.send(result.element);
    }
  }
  finishAuth(user, successElement) {
    this.user = user;
    this.account = this.server.accounts.get(user) ?? this.server.addAccount(user, "");
    this.state = "await-stream-restart";
    this.resetParser();
    this.send(successElement);
  }
  handleBindIq(element) {
    const iq = parseIq(element);
    if (iq.payloadName === "bind" && iq.payloadXmlns === NS.BIND) {
      const requested = iq.payload.childText("resource");
      let resource = requested || generateResource("paw");
      const existing = this.server.sessionForFull(this.bareJid + "/" + resource);
      if (existing && existing !== this) {
        resource = resource + "-" + Math.random().toString(36).slice(2, 6);
      }
      this.resource = resource;
      this.state = "ready";
      this.send(iqResult(element, el("bind", { xmlns: NS.BIND }, [
        el("jid", {}, [], this.fullJid),
      ])));
      this.deliverOffline();
      return;
    }
    if (iq.payloadName === "session" && iq.payloadXmlns === NS.SESSION) {
      this.send(iqResult(element));
      return;
    }
    this.send(iqError(element, "not-authorized"));
  }
  deliverOffline() {
    if (!this.account) return 0;
    const queued = this.account.offline.splice(0, this.account.offline.length);
    for (const element of queued) {
      this.send(element);
    }
    return queued.length;
  }
  handlePresence(element) {
    const presence = parsePresence(element);
    const to = presence.to;
    if (to) {
      const parsedTo = Jid.tryParse(to);
      if (parsedTo && parsedTo.domain === this.server.conferenceDomain) {
        return this.handleMucPresence(element, parsedTo);
      }
      if (presence.type && ["subscribe", "subscribed", "unsubscribe", "unsubscribed", "probe"].includes(presence.type)) {
        return this.handleSubscriptionPresence(element, presence);
      }
      const directed = element.clone();
      directed.setAttr("from", this.fullJid);
      const delivered = parsedTo && parsedTo.isFull
        ? this.server.deliverToFull(parsedTo.full, directed)
        : this.server.deliverToBare(parsedTo.bare, directed);
      return;
    }
    if (presence.type === "unavailable") {
      this.server.broadcastPresence(this, element);
      this.presenceElement = null;
      return;
    }
    if (presence.type === null) {
      const firstPresence = this.presenceElement === null;
      this.presenceElement = element.clone();
      this.server.broadcastPresence(this, element);
      if (firstPresence) {
        this.server.sendContactPresences(this);
      }
      return;
    }
  }
  handleSubscriptionPresence(element, presence) {
    const targetBare = bareJid(presence.to);
    const targetAccount = this.server.accountForBare(targetBare);
    const myAccount = this.account;
    const stamped = element.clone();
    stamped.setAttr("from", this.bareJid);
    stamped.setAttr("to", targetBare);
    if (presence.type === "subscribe") {
      const item = myAccount.roster.requestSubscription(targetBare);
      this.server.pushRoster(myAccount, item);
      if (targetAccount) {
        if (!targetAccount.roster.has(this.bareJid)) {
          const created = targetAccount.roster.set({ jid: this.bareJid, subscription: "none" });
          this.server.pushRoster(targetAccount, created);
        }
        const theirItem = targetAccount.roster.get(this.bareJid);
        if (theirItem && (theirItem.approved || theirItem.canSeeMyPresence)) {
          this.approveSubscription(targetAccount, myAccount);
          return;
        }
      }
      this.server.deliverToBare(targetBare, stamped);
      return;
    }
    if (presence.type === "subscribed") {
      if (targetAccount) {
        this.approveSubscription(myAccount, targetAccount);
      } else {
        const item = myAccount.roster.approveSubscription(targetBare);
        this.server.pushRoster(myAccount, item);
      }
      return;
    }
    if (presence.type === "unsubscribe") {
      const item = myAccount.roster.cancelSubscription(targetBare);
      if (item) this.server.pushRoster(myAccount, item);
      if (targetAccount) {
        const theirItem = targetAccount.roster.get(this.bareJid);
        if (theirItem) {
          theirItem.subscription = theirItem.subscription === "both" ? "to"
            : theirItem.subscription === "from" ? "none" : theirItem.subscription;
          this.server.pushRoster(targetAccount, theirItem);
        }
      }
      this.server.deliverToBare(targetBare, stamped);
      return;
    }
    if (presence.type === "unsubscribed") {
      const item = myAccount.roster.get(targetBare);
      if (item) {
        item.subscription = item.subscription === "both" ? "to"
          : item.subscription === "from" ? "none" : item.subscription;
        item.approved = false;
        this.server.pushRoster(myAccount, item);
      }
      if (targetAccount) {
        const theirItem = targetAccount.roster.get(this.bareJid);
        if (theirItem) {
          theirItem.subscription = theirItem.subscription === "both" ? "from"
            : theirItem.subscription === "to" ? "none" : theirItem.subscription;
          theirItem.ask = null;
          this.server.pushRoster(targetAccount, theirItem);
        }
      }
      this.server.deliverToBare(targetBare, stamped);
      return;
    }
    if (presence.type === "probe") {
      if (targetAccount && targetAccount.roster.get(this.bareJid)?.canSeeMyPresence) {
        for (const session of this.server.sessionsFor(targetBare)) {
          if (session.presenceElement) {
            const copy = session.presenceElement.clone();
            copy.setAttr("from", session.fullJid);
            copy.setAttr("to", this.fullJid);
            this.send(copy);
          }
        }
      }
    }
  }
  approveSubscription(approverAccount, requesterAccount) {
    const approverItem = approverAccount.roster.approveSubscription(requesterAccount.bare);
    this.server.pushRoster(approverAccount, approverItem);
    let requesterItem = requesterAccount.roster.get(approverAccount.bare);
    if (!requesterItem) {
      requesterItem = requesterAccount.roster.set({ jid: approverAccount.bare, subscription: "none" });
    }
    requesterItem.subscription = requesterItem.subscription === "from" ? "both" : "to";
    requesterItem.ask = null;
    this.server.pushRoster(requesterAccount, requesterItem);
    const subscribed = buildPresence({
      from: approverAccount.bare,
      to: requesterAccount.bare,
      type: "subscribed",
    });
    this.server.deliverToBare(requesterAccount.bare, subscribed);
    for (const session of this.server.sessionsFor(approverAccount.bare)) {
      if (session.presenceElement) {
        const copy = session.presenceElement.clone();
        copy.setAttr("from", session.fullJid);
        copy.setAttr("to", requesterAccount.bare);
        this.server.deliverToBare(requesterAccount.bare, copy);
      }
    }
  }
  handleMucPresence(element, parsedTo) {
    const roomJid = parsedTo.bare;
    const nick = parsedTo.resource;
    const presence = parsePresence(element);
    if (presence.type === "unavailable") {
      this.leaveMucRoom(roomJid, nick, presence.status);
      return;
    }
    if (!nick) {
      this.send(errorBounce(element, "jid-malformed", this.server.conferenceDomain));
      return;
    }
    const x = element.child("x", NS.MUC);
    const password = x ? x.childText("password") : null;
    const historyElement = x ? x.child("history") : null;
    const historyRequest = historyElement ? {
      maxStanzas: historyElement.getAttr("maxstanzas") ? Number.parseInt(historyElement.getAttr("maxstanzas"), 10) : undefined,
      maxChars: historyElement.getAttr("maxchars") ? Number.parseInt(historyElement.getAttr("maxchars"), 10) : undefined,
      seconds: historyElement.getAttr("seconds") ? Number.parseInt(historyElement.getAttr("seconds"), 10) : undefined,
      since: historyElement.getAttr("since") ?? undefined,
    } : { maxStanzas: 20 };
    let room = this.server.muc.getRoom(roomJid);
    let created = false;
    if (!room) {
      room = this.server.muc.createRoom(parsedTo.local, this.bareJid, { locked: false });
      created = true;
    }
    let result;
    try {
      result = room.join({
        nick,
        jid: this.fullJid,
        password,
        show: presence.show,
        status: presence.status,
        history: historyRequest,
      });
    } catch (error) {
      const bounce = buildPresence({
        from: roomJid + "/" + nick,
        to: this.fullJid,
        type: "error",
        children: [el("x", { xmlns: NS.MUC })],
      });
      bounce.append(buildErrorElement(error.condition ?? "forbidden", { text: error.text }));
      this.send(bounce);
      return;
    }
    this.mucRooms.set(roomJid, nick);
    const occupant = result.occupant;
    for (const member of room.occupants.values()) {
      if (member.nick === nick) continue;
      const memberPresence = room.presenceFor(member, {
        to: this.fullJid,
        forModerator: occupant.isModerator,
      });
      this.send(memberPresence);
    }
    const statusCodes = [...result.statusCodes];
    if (created && !statusCodes.includes(201)) statusCodes.push(201);
    const selfPresence = room.presenceFor(occupant, {
      to: this.fullJid,
      statusCodes,
      forModerator: true,
    });
    this.send(selfPresence);
    for (const member of room.occupants.values()) {
      if (member.nick === nick) continue;
      const copy = room.presenceFor(occupant, {
        to: member.jid,
        forModerator: member.isModerator,
      });
      this.server.deliverToFull(member.jid, copy) || this.server.deliverToBare(bareJid(member.jid), copy);
    }
    for (const entry of result.history) {
      const historyMessage = buildMessage({
        from: entry.from,
        to: this.fullJid,
        type: "groupchat",
        body: entry.body,
        subject: entry.subject,
        id: entry.id,
        delay: { stamp: new Date(entry.stamp).toISOString(), from: roomJid },
      });
      this.send(historyMessage);
    }
    if (room.subject) {
      const subjectMessage = room.subjectMessage(this.fullJid);
      this.send(subjectMessage);
    }
  }
  leaveMucRoom(roomJid, nick, statusText = null) {
    const room = this.server.muc.getRoom(roomJid);
    this.mucRooms.delete(roomJid);
    if (!room || !nick) return;
    const occupant = room.leave(nick);
    if (!occupant) return;
    const unavailable = room.presenceFor(occupant, {
      to: this.fullJid,
      type: "unavailable",
      statusCodes: [110],
      statusText,
    });
    this.send(unavailable);
    for (const member of room.occupants.values()) {
      const copy = room.presenceFor(occupant, {
        to: member.jid,
        type: "unavailable",
        statusText,
      });
      this.server.deliverToFull(member.jid, copy) || this.server.deliverToBare(bareJid(member.jid), copy);
    }
    if (room.occupants.size === 0 && !room.config.persistent) {
      this.server.muc.destroyRoom(roomJid);
    }
  }
  handleIq(element) {
    const iq = parseIq(element);
    const to = iq.to;
    const parsedTo = to ? Jid.tryParse(to) : null;
    if (iq.type === "result" || iq.type === "error") {
      if (parsedTo && parsedTo.domain === this.server.domain && parsedTo.local) {
        const forwarded = element.clone();
        forwarded.setAttr("from", this.fullJid);
        this.server.deliverToBare(parsedTo.bare, forwarded);
      }
      return;
    }
    if (iq.payloadName === "session" && iq.payloadXmlns === NS.SESSION) {
      this.send(iqResult(element));
      return;
    }
    if (isCarbonsEnable(element)) {
      this.server.carbons.enable(this.fullJid);
      this.send(iqResult(element));
      return;
    }
    if (isCarbonsDisable(element)) {
      this.server.carbons.disable(this.fullJid);
      this.send(iqResult(element));
      return;
    }
    if (iq.payloadXmlns === NS.ROSTER) {
      return this.handleRosterIq(element, iq);
    }
    if (iq.payloadXmlns === NS.DISCO_INFO || iq.payloadXmlns === NS.DISCO_ITEMS) {
      return this.handleDiscoIq(element, iq, parsedTo);
    }
    if (iq.payloadXmlns === NS.PING) {
      this.send(iqResult(element));
      return;
    }
    if (iq.payloadXmlns === NS.VERSION) {
      if (parsedTo && parsedTo.local && parsedTo.domain === this.server.domain && parsedTo.bare !== this.bareJid) {
        return this.forwardIq(element, parsedTo);
      }
      this.send(buildVersionResult(element, {
        name: this.server.serverName,
        version: this.server.version,
        os: "TempleOS-paw",
      }));
      return;
    }
    if (iq.payloadXmlns === NS.TIME) {
      if (parsedTo && parsedTo.local && parsedTo.bare !== this.bareJid) {
        return this.forwardIq(element, parsedTo);
      }
      this.send(buildTimeResult(element, new Date(), "+00:00"));
      return;
    }
    if (iq.payloadXmlns === NS.LAST) {
      const targetAccount = parsedTo ? this.server.accountForBare(parsedTo.bare) : this.account;
      const seconds = targetAccount ? Math.floor((Date.now() - targetAccount.lastActivity) / 1000) : 0;
      this.send(iqResult(element, el("query", { xmlns: NS.LAST, seconds: String(seconds) })));
      return;
    }
    if (iq.payloadXmlns === NS.MAM) {
      return this.handleMamIq(element, iq, parsedTo);
    }
    if (iq.payloadXmlns === NS.PUBSUB || iq.payloadXmlns === NS.PUBSUB_OWNER) {
      return this.handlePubSubIq(element, iq, parsedTo);
    }
    if (iq.payloadXmlns === NS.MUC_ADMIN || iq.payloadXmlns === NS.MUC_OWNER) {
      return this.handleMucIq(element, iq, parsedTo);
    }
    if (iq.payloadXmlns === NS.VCARD) {
      return this.handleVcardIq(element, iq, parsedTo);
    }
    if (iq.payloadXmlns === NS.BLOCKING) {
      return this.handleBlockingIq(element, iq);
    }
    if (iq.payloadXmlns === NS.PRIVATE) {
      return this.handlePrivateIq(element, iq);
    }
    if (parsedTo && parsedTo.local && parsedTo.domain === this.server.domain && parsedTo.bare !== this.bareJid) {
      return this.forwardIq(element, parsedTo);
    }
    this.send(iqError(element, "feature-not-implemented"));
  }
  forwardIq(element, parsedTo) {
    const forwarded = element.clone();
    forwarded.setAttr("from", this.fullJid);
    const delivered = parsedTo.isFull
      ? this.server.deliverToFull(parsedTo.full, forwarded)
      : this.server.deliverToBare(parsedTo.bare, forwarded);
    if (delivered === 0) {
      this.send(iqError(element, "service-unavailable"));
    }
  }
  handleRosterIq(element, iq) {
    const account = this.account;
    if (iq.type === "get") {
      const ver = iq.payload.getAttr("ver");
      if (ver && ver === account.roster.versionHash()) {
        this.send(iqResult(element));
        return;
      }
      const result = iqResult(element, account.roster.toQueryElement({ withVersion: true }));
      this.send(result);
      return;
    }
    if (iq.type === "set") {
      for (const itemElement of iq.payload.childrenNamed("item")) {
        const item = RosterItem.fromElement(itemElement);
        if (item.subscription === "remove") {
          account.roster.remove(item.jid);
          const removed = new RosterItem({ jid: item.jid, subscription: "remove" });
          this.server.pushRoster(account, removed);
          const targetAccount = this.server.accountForBare(item.jid);
          if (targetAccount) {
            const theirItem = targetAccount.roster.get(this.bareJid);
            if (theirItem) {
              theirItem.subscription = "none";
              theirItem.ask = null;
              this.server.pushRoster(targetAccount, theirItem);
            }
          }
        } else {
          const existing = account.roster.get(item.jid);
          const merged = new RosterItem({
            jid: item.jid,
            name: item.name,
            groups: item.groups,
            subscription: existing ? existing.subscription : "none",
            ask: existing ? existing.ask : null,
            approved: existing ? existing.approved : false,
          });
          account.roster.set(merged);
          this.server.pushRoster(account, merged);
        }
      }
      this.send(iqResult(element));
      return;
    }
    this.send(iqError(element, "bad-request"));
  }
  handleDiscoIq(element, iq, parsedTo) {
    const node = iq.payload.getAttr("node");
    const target = parsedTo ? parsedTo.bare : this.server.domain;
    if (target === this.server.conferenceDomain && iq.payloadXmlns === NS.DISCO_ITEMS && !node) {
      this.send(buildDiscoItemsResult(element, this.server.muc.listItems()));
      return;
    }
    if (target === this.server.pubsubDomain && iq.payloadXmlns === NS.DISCO_ITEMS && !node) {
      const items = this.server.pubsub.listNodes().map((pubNode) => ({
        jid: this.server.pubsubDomain,
        node: pubNode.id,
        name: pubNode.config.title,
      }));
      this.send(buildDiscoItemsResult(element, items));
      return;
    }
    if (parsedTo && parsedTo.domain === this.server.conferenceDomain && parsedTo.local) {
      const room = this.server.muc.getRoom(parsedTo.bare);
      if (!room) {
        this.send(iqError(element, "item-not-found"));
        return;
      }
      if (iq.payloadXmlns === NS.DISCO_INFO) {
        const info = new DiscoInfo({
          identities: [{ category: "conference", type: "text", name: room.name }],
          features: [NS.DISCO_INFO, NS.DISCO_ITEMS, NS.MUC, NS.MAM],
          forms: [buildForm({
            type: "result",
            formType: "http://jabber.org/protocol/muc#roominfo",
            fields: [
              { var: "muc#roominfo_description", type: "text-single", value: room.description },
              { var: "muc#roominfo_occupants", type: "text-single", value: String(room.occupants.size) },
              { var: "muc#roominfo_subject", type: "text-single", value: room.subject },
            ],
          })],
        });
        this.send(iqResult(element, info.toElement()));
        return;
      }
      const items = [...room.occupants.values()].map((occupant) => ({
        jid: room.jid + "/" + occupant.nick,
        name: occupant.nick,
      }));
      this.send(buildDiscoItemsResult(element, items));
      return;
    }
    if (parsedTo && parsedTo.local && parsedTo.domain === this.server.domain && parsedTo.bare !== this.bareJid && !node) {
      if (iq.payloadXmlns === NS.DISCO_ITEMS) {
        this.send(buildDiscoItemsResult(element, []));
        return;
      }
      return this.forwardIq(element, parsedTo);
    }
    if (node && node.includes("#")) {
      const info = new DiscoInfo({
        identities: [{ category: "client", type: "pc", name: "TempleOS-paw" }],
        features: [NS.DISCO_INFO, NS.CAPS, NS.CHATSTATES, NS.RECEIPTS, NS.MUC, NS.MAM, NS.CARBONS, NS.OMEMO],
        node,
      });
      this.send(iqResult(element, info.toElement()));
      return;
    }
    const handled = this.server.disco.handleQuery(element);
    if (handled) {
      this.send(handled);
      return;
    }
    if (iq.payloadXmlns === NS.DISCO_ITEMS) {
      this.send(buildDiscoItemsResult(element, [], node));
      return;
    }
    const info = serverDiscoInfo(this.server.domain, { name: this.server.serverName });
    this.send(iqResult(element, info.toElement()));
  }
  handleMamIq(element, iq, parsedTo) {
    let archive = null;
    if (parsedTo && parsedTo.domain === this.server.conferenceDomain && parsedTo.local) {
      const room = this.server.muc.getRoom(parsedTo.bare);
      if (!room) {
        this.send(iqError(element, "item-not-found"));
        return;
      }
      archive = new MamArchive(parsedTo.bare);
      for (const entry of room.history) {
        archive.entries.push({
          id: entry.id,
          stamp: entry.stamp,
          from: entry.from,
          to: room.jid,
          type: "groupchat",
          body: entry.body,
          subject: entry.subject,
          stanza: buildMessage({ from: entry.from, to: room.jid, type: "groupchat", body: entry.body, id: entry.id }),
        });
        archive.byId.set(entry.id, archive.entries[archive.entries.length - 1]);
      }
    } else {
      archive = this.account.archive;
    }
    if (iq.payloadName === "query") {
      const fin = runMamQuery(archive, element, (resultMessage) => this.send(resultMessage));
      this.send(fin);
      return;
    }
    if (iq.payloadName === "prefs") {
      if (iq.type === "get") {
        this.send(iqResult(element, archive.preferencesElement()));
        return;
      }
      const prefs = archive.parsePreferences(iq.payload);
      archive.setPreferences(prefs);
      this.send(iqResult(element, archive.preferencesElement()));
      return;
    }
    if (iq.payloadName === "metadata") {
      const metadata = archive.metadata();
      const first = archive.entries[0];
      const last = archive.entries[archive.entries.length - 1];
      this.send(buildMamMetadataResult(element, {
        ...metadata,
        startId: first ? first.id : "",
        endId: last ? last.id : "",
      }));
      return;
    }
    this.send(iqError(element, "feature-not-implemented"));
  }
  pubsubServiceFor(parsedTo) {
    if (!parsedTo || parsedTo.bare === this.server.pubsubDomain) {
      return { service: this.server.pubsub, ownerBare: null };
    }
    const account = this.server.accountForBare(parsedTo.bare);
    if (account) {
      return { service: account.pep, ownerBare: account.bare };
    }
    return { service: this.server.pubsub, ownerBare: null };
  }
  handlePubSubIq(element, iq, parsedTo) {
    const { service, ownerBare } = this.pubsubServiceFor(parsedTo);
    const action = iq.payload.children[0];
    if (!action) {
      this.send(iqError(element, "bad-request"));
      return;
    }
    try {
      if (action.name === "publish") {
        const nodeId = action.getAttr("node");
        const node = service.getOrCreateNode(nodeId, ownerBare ?? this.bareJid);
        const itemElement = action.child("item");
        const item = PubSubItem.fromElement(itemElement);
        if (!item.id) item.id = "item-" + Math.random().toString(36).slice(2, 10);
        node.publish(item, this.bareJid);
        const result = iqResult(element, el("pubsub", { xmlns: NS.PUBSUB }, [
          el("publish", { node: nodeId }, [el("item", { id: item.id })]),
        ]));
        this.send(result);
        service.notifySubscribers(node, item, (jid, message) => {
          message.setAttr("from", ownerBare ?? this.server.pubsubDomain);
          this.server.deliverToBare(jid, message);
        }, { exclude: null });
        return;
      }
      if (action.name === "subscribe") {
        const nodeId = action.getAttr("node");
        const node = service.getNode(nodeId);
        if (!node) throw new StanzaError("item-not-found", { text: "node not found" });
        const subscription = node.subscribe(this.bareJid, {
          hasPresenceSubscription: true,
          inRosterGroup: true,
        });
        this.send(iqResult(element, el("pubsub", { xmlns: NS.PUBSUB }, [
          el("subscription", {
            node: nodeId,
            jid: this.bareJid,
            subid: subscription.subid,
            subscription: subscription.state,
          }),
        ])));
        if (node.config.sendLastPublished !== "never" && node.lastItem()) {
          const message = service.notificationFor(node, node.lastItem(), {
            to: this.bareJid,
            from: ownerBare ?? this.server.pubsubDomain,
            subscriptionId: subscription.subid,
          });
          this.send(message);
        }
        return;
      }
      if (action.name === "unsubscribe") {
        const node = service.getNode(action.getAttr("node"));
        if (!node) throw new StanzaError("item-not-found", { text: "node not found" });
        node.unsubscribe(this.bareJid, action.getAttr("subid"));
        this.send(iqResult(element));
        return;
      }
      if (action.name === "items") {
        const nodeId = action.getAttr("node");
        const node = service.getNode(nodeId);
        if (!node) throw new StanzaError("item-not-found", { text: "node not found" });
        const maxItems = action.getAttr("max_items") ? Number.parseInt(action.getAttr("max_items"), 10) : null;
        const itemIds = action.childrenNamed("item").map((item) => item.getAttr("id")).filter(Boolean);
        const rsmElement = iq.payload.child("set", NS.RSM) ?? action.child("set", NS.RSM);
        const rsm = rsmElement ? parseRsm(rsmElement) : null;
        const { items, page } = node.getItems({
          maxItems,
          itemIds: itemIds.length > 0 ? itemIds : null,
          rsm,
        });
        const children = [el("items", { node: nodeId }, items.map((item) => item.toElement()))];
        if (page) children.push(rsmResultElement(page));
        this.send(iqResult(element, el("pubsub", { xmlns: NS.PUBSUB }, children)));
        return;
      }
      if (action.name === "retract") {
        const node = service.getNode(action.getAttr("node"));
        if (!node) throw new StanzaError("item-not-found", { text: "node not found" });
        const itemId = action.child("item").getAttr("id");
        const item = node.retract(itemId, this.bareJid);
        this.send(iqResult(element));
        if (action.getAttr("notify") === "true" || node.config.notifyRetract) {
          service.notifySubscribers(node, item, (jid, message) => {
            message.setAttr("from", ownerBare ?? this.server.pubsubDomain);
            this.server.deliverToBare(jid, message);
          }, { retracted: true });
        }
        return;
      }
      if (action.name === "create") {
        const nodeId = action.getAttr("node") ?? "node-" + Math.random().toString(36).slice(2, 10);
        const node = service.createNode(nodeId, ownerBare ?? this.bareJid);
        const configure = iq.payload.child("configure");
        if (configure) {
          const form = configure.children.find((child) => child.name === "x");
          if (form) node.applyConfig(form);
        }
        this.send(iqResult(element, el("pubsub", { xmlns: NS.PUBSUB }, [
          el("create", { node: nodeId }),
        ])));
        return;
      }
      if (action.name === "subscriptions") {
        const subscriptions = service.subscriptionsFor(this.bareJid).map((sub) =>
          el("subscription", { node: sub.node, jid: sub.jid, subid: sub.subid, subscription: sub.state }));
        this.send(iqResult(element, el("pubsub", { xmlns: NS.PUBSUB }, [
          el("subscriptions", {}, subscriptions),
        ])));
        return;
      }
      if (action.name === "affiliations") {
        const affiliations = service.affiliationsFor(this.bareJid).map((entry) =>
          el("affiliation", { node: entry.node, affiliation: entry.affiliation }));
        this.send(iqResult(element, el("pubsub", { xmlns: NS.PUBSUB }, [
          el("affiliations", {}, affiliations),
        ])));
        return;
      }
      if (action.name === "configure") {
        const node = service.getNode(action.getAttr("node"));
        if (!node) throw new StanzaError("item-not-found", { text: "node not found" });
        if (iq.type === "get") {
          this.send(iqResult(element, el("pubsub", { xmlns: NS.PUBSUB_OWNER }, [
            el("configure", { node: node.id }, [node.configForm()]),
          ])));
          return;
        }
        const form = action.children.find((child) => child.name === "x");
        if (form) node.applyConfig(form);
        this.send(iqResult(element));
        return;
      }
      if (action.name === "delete") {
        service.deleteNode(action.getAttr("node"), ownerBare ?? this.bareJid);
        this.send(iqResult(element));
        return;
      }
      if (action.name === "purge") {
        const node = service.getNode(action.getAttr("node"));
        if (!node) throw new StanzaError("item-not-found", { text: "node not found" });
        node.purge(ownerBare ?? this.bareJid);
        this.send(iqResult(element));
        return;
      }
      this.send(iqError(element, "feature-not-implemented"));
    } catch (error) {
      this.send(iqError(element, error.condition ?? "internal-server-error", { text: error.text ?? error.message }));
    }
  }
  handleMucIq(element, iq, parsedTo) {
    const room = parsedTo ? this.server.muc.getRoom(parsedTo.bare) : null;
    if (!room) {
      this.send(iqError(element, "item-not-found"));
      return;
    }
    const occupant = room.occupantByJid(this.fullJid) ?? room.occupantByJid(this.bareJid);
    const myAffiliation = room.affiliationOf(this.bareJid);
    try {
      if (iq.payloadXmlns === NS.MUC_OWNER) {
        if (myAffiliation !== "owner") {
          throw new StanzaError("forbidden", { text: "owner only" });
        }
        const destroy = iq.payload.child("destroy");
        if (destroy) {
          const members = [...room.occupants.values()];
          const x = room.destroy(destroy.childText("reason"), destroy.getAttr("jid"));
          for (const member of members) {
            const unavailable = buildPresence({
              from: room.jid + "/" + member.nick,
              to: member.jid,
              type: "unavailable",
              children: [x.clone()],
            });
            this.server.deliverToFull(member.jid, unavailable) ||
              this.server.deliverToBare(bareJid(member.jid), unavailable);
          }
          this.server.muc.destroyRoom(room.jid);
          this.send(iqResult(element));
          return;
        }
        if (iq.type === "get") {
          this.send(iqResult(element, el("query", { xmlns: NS.MUC_OWNER }, [room.configForm()])));
          return;
        }
        const form = iq.payload.children.find((child) => child.name === "x");
        if (form) {
          room.applyConfig(form);
        } else {
          room.locked = false;
        }
        this.send(iqResult(element));
        for (const member of room.occupants.values()) {
          const notice = buildMessage({
            from: room.jid,
            to: member.jid,
            type: "groupchat",
            children: [el("x", { xmlns: NS.MUC_USER }, [el("status", { code: "104" })])],
          });
          this.server.deliverToFull(member.jid, notice) || this.server.deliverToBare(bareJid(member.jid), notice);
        }
        return;
      }
      if (iq.type === "get") {
        const queryItem = iq.payload.child("item");
        const affiliation = queryItem ? queryItem.getAttr("affiliation") : null;
        const role = queryItem ? queryItem.getAttr("role") : null;
        let items = [];
        if (affiliation) {
          items = [...room.affiliations.entries()]
            .filter(([, value]) => value === affiliation)
            .map(([jid, value]) => el("item", { jid, affiliation: value }));
        } else if (role) {
          items = [...room.occupants.values()]
            .filter((member) => member.role === role)
            .map((member) => el("item", { nick: member.nick, jid: member.jid, role: member.role, affiliation: member.affiliation }));
        }
        this.send(iqResult(element, el("query", { xmlns: NS.MUC_ADMIN }, items)));
        return;
      }
      if (!occupant || !occupant.isModerator) {
        if (!["admin", "owner"].includes(myAffiliation)) {
          throw new StanzaError("forbidden", { text: "moderator only" });
        }
      }
      for (const itemElement of iq.payload.childrenNamed("item")) {
        const nick = itemElement.getAttr("nick");
        const jid = itemElement.getAttr("jid");
        const role = itemElement.getAttr("role");
        const affiliation = itemElement.getAttr("affiliation");
        const reason = itemElement.childText("reason");
        if (affiliation && jid) {
          room.setAffiliation(jid, affiliation);
          const target = room.occupantByJid(jid);
          if (target) {
            if (affiliation === "outcast") {
              const kicked = room.kick(target.nick, reason);
              this.notifyMucRemoval(room, kicked.occupant, [301], reason, this.bareJid);
            } else {
              target.role = room.defaultRole(affiliation);
              this.broadcastOccupantPresence(room, target);
            }
          }
        } else if (role && nick) {
          if (role === "none") {
            const kicked = room.kick(nick, reason);
            this.notifyMucRemoval(room, kicked.occupant, [307], reason, this.bareJid);
          } else {
            const target = room.setRole(nick, role);
            this.broadcastOccupantPresence(room, target);
          }
        }
      }
      this.send(iqResult(element));
    } catch (error) {
      this.send(iqError(element, error.condition ?? "internal-server-error", { text: error.text ?? error.message }));
    }
  }
  broadcastOccupantPresence(room, occupant) {
    for (const member of room.occupants.values()) {
      const presence = room.presenceFor(occupant, {
        to: member.jid,
        forModerator: member.isModerator,
        statusCodes: member.nick === occupant.nick ? [110] : [],
      });
      this.server.deliverToFull(member.jid, presence) || this.server.deliverToBare(bareJid(member.jid), presence);
    }
  }
  notifyMucRemoval(room, occupant, statusCodes, reason, actor) {
    const selfPresence = room.presenceFor(occupant, {
      to: occupant.jid,
      type: "unavailable",
      statusCodes: [...statusCodes, 110],
      reason,
      actor,
    });
    this.server.deliverToFull(occupant.jid, selfPresence) ||
      this.server.deliverToBare(bareJid(occupant.jid), selfPresence);
    for (const member of room.occupants.values()) {
      const presence = room.presenceFor(occupant, {
        to: member.jid,
        type: "unavailable",
        statusCodes,
        reason,
        actor,
      });
      this.server.deliverToFull(member.jid, presence) || this.server.deliverToBare(bareJid(member.jid), presence);
    }
    for (const session of this.server.sessions) {
      if (session.bareJid === bareJid(occupant.jid)) {
        session.mucRooms.delete(room.jid);
      }
    }
  }
  handleVcardIq(element, iq, parsedTo) {
    if (iq.type === "get") {
      const target = parsedTo && parsedTo.local ? this.server.accountForBare(parsedTo.bare) : this.account;
      if (!target) {
        this.send(iqError(element, "item-not-found"));
        return;
      }
      const children = Object.entries(target.vcard).map(([key, value]) => el(key, {}, [], String(value)));
      this.send(iqResult(element, el("vCard", { xmlns: NS.VCARD }, children)));
      return;
    }
    if (iq.type === "set") {
      const vcard = {};
      for (const child of iq.payload.children) {
        vcard[child.name] = child.textContent();
      }
      this.account.vcard = vcard;
      this.send(iqResult(element));
      return;
    }
    this.send(iqError(element, "bad-request"));
  }
  handleBlockingIq(element, iq) {
    const action = iq.payload;
    if (iq.type === "get" && action.name === "blocklist") {
      const items = [...this.account.blocked].map((jid) => el("item", { jid }));
      this.send(iqResult(element, el("blocklist", { xmlns: NS.BLOCKING }, items)));
      return;
    }
    if (action.name === "block") {
      for (const item of action.childrenNamed("item")) {
        this.account.blocked.add(bareJid(item.getAttr("jid")));
      }
      this.send(iqResult(element));
      return;
    }
    if (action.name === "unblock") {
      const items = action.childrenNamed("item");
      if (items.length === 0) {
        this.account.blocked.clear();
      } else {
        for (const item of items) {
          this.account.blocked.delete(bareJid(item.getAttr("jid")));
        }
      }
      this.send(iqResult(element));
      return;
    }
    this.send(iqError(element, "bad-request"));
  }
  handlePrivateIq(element, iq) {
    if (!this.account.privateStorage) {
      this.account.privateStorage = new Map();
    }
    const child = iq.payload.children[0];
    if (!child) {
      this.send(iqError(element, "bad-request"));
      return;
    }
    const key = child.name + "|" + (child.xmlns ?? "");
    if (iq.type === "get") {
      const stored = this.account.privateStorage.get(key) ?? el(child.name, { xmlns: child.xmlns });
      this.send(iqResult(element, el("query", { xmlns: NS.PRIVATE }, [stored.clone()])));
      return;
    }
    if (iq.type === "set") {
      this.account.privateStorage.set(key, child.clone());
      this.send(iqResult(element));
      return;
    }
    this.send(iqError(element, "bad-request"));
  }
}
export function createServerWithAccounts(domain, accounts) {
  const server = new XmppServer({ domain });
  for (const [username, password] of Object.entries(accounts)) {
    server.addAccount(username, password);
  }
  return server;
}
