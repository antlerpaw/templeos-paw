import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
import { Jid, bareJid } from "./jid.mjs";
import { buildIq, buildMessage, buildPresence, iqResult, parseMessage, parsePresence } from "./stanza.mjs";
import { buildForm, formValues, parseForm } from "./forms.mjs";
import { StanzaError } from "./errors.mjs";
export const MUC_ROLES = Object.freeze(["none", "visitor", "participant", "moderator"]);
export const MUC_AFFILIATIONS = Object.freeze(["none", "member", "admin", "owner", "outcast"]);

export const MUC_STATUS_CODES = Object.freeze({
  "100": "room is not anonymous",
  "101": "affiliation changed while not in room",
  "102": "room shows unavailable members",
  "103": "room does not show unavailable members",
  "104": "non-privacy-related room configuration change",
  "110": "self-presence",
  "170": "room logging enabled",
  "171": "room logging disabled",
  "172": "room is non-anonymous",
  "173": "room is semi-anonymous",
  "174": "room is fully anonymous",
  "201": "new room created",
  "210": "nickname assigned by service",
  "301": "banned from room",
  "303": "nickname change",
  "307": "kicked from room",
  "321": "removed due to affiliation change",
  "322": "removed due to members-only change",
  "333": "removed due to system shutdown",
});

export function mucStatusText(code) {
  return MUC_STATUS_CODES[String(code)] ?? "unknown status " + code;
}
export function roleRank(role) {
  return MUC_ROLES.indexOf(role);
}
export function affiliationRank(affiliation) {
  const order = ["outcast", "none", "member", "admin", "owner"];
  return order.indexOf(affiliation);
}
export class MucOccupant {
  constructor(options) {
    this.nick = options.nick;
    this.jid = options.jid ?? null;
    this.role = options.role ?? "participant";
    this.affiliation = options.affiliation ?? "none";
    this.show = options.show ?? null;
    this.status = options.status ?? null;
    this.joinedAt = options.joinedAt ?? Date.now();
  }
  toItemElement(options = {}) {
    const attrs = { affiliation: this.affiliation, role: this.role };
    if (options.includeJid && this.jid) attrs.jid = this.jid;
    if (options.nick) attrs.nick = options.nick;
    return el("item", attrs);
  }
  get canSpeak() {
    return roleRank(this.role) >= roleRank("participant");
  }
  get isModerator() {
    return this.role === "moderator";
  }
  clone() {
    return new MucOccupant({ ...this });
  }
}
export class MucRoom {
  constructor(options) {
    this.jid = bareJid(options.jid);
    this.name = options.name ?? Jid.parse(this.jid).local;
    this.description = options.description ?? "";
    this.subject = options.subject ?? "";
    this.subjectBy = options.subjectBy ?? null;
    this.occupants = new Map();
    this.affiliations = new Map();
    this.history = [];
    this.historyLimit = options.historyLimit ?? 50;
    this.config = {
      persistent: options.persistent ?? false,
      membersOnly: options.membersOnly ?? false,
      moderated: options.moderated ?? false,
      passwordProtected: Boolean(options.password),
      password: options.password ?? null,
      anonymous: options.anonymous ?? "semi",
      allowInvites: options.allowInvites ?? true,
      allowPrivateMessages: options.allowPrivateMessages ?? true,
      maxUsers: options.maxUsers ?? 200,
      logging: options.logging ?? false,
      public: options.public ?? true,
      subjectLocked: options.subjectLocked ?? false,
    };
    this.createdAt = Date.now();
    this.locked = options.locked ?? false;
    if (options.owner) {
      this.affiliations.set(bareJid(options.owner), "owner");
    }
  }
  affiliationOf(jid) {
    return this.affiliations.get(bareJid(jid)) ?? "none";
  }
  setAffiliation(jid, affiliation) {
    if (!MUC_AFFILIATIONS.includes(affiliation)) {
      throw new Error("invalid affiliation " + affiliation);
    }
    const bare = bareJid(jid);
    if (affiliation === "none") {
      this.affiliations.delete(bare);
    } else {
      this.affiliations.set(bare, affiliation);
    }
    for (const occupant of this.occupants.values()) {
      if (occupant.jid && bareJid(occupant.jid) === bare) {
        occupant.affiliation = affiliation;
      }
    }
    return affiliation;
  }
  defaultRole(affiliation) {
    if (affiliation === "owner" || affiliation === "admin") return "moderator";
    if (affiliation === "member") return "participant";
    if (this.config.moderated) return "visitor";
    return "participant";
  }
  join(options) {
    const nick = options.nick;
    const realJid = options.jid;
    const bare = bareJid(realJid);
    if (!nick) {
      throw new StanzaError("jid-malformed", { text: "nick required" });
    }
    if (this.locked && this.affiliationOf(bare) !== "owner") {
      throw new StanzaError("not-allowed", { text: "room is locked" });
    }
    const affiliation = this.affiliationOf(bare);
    if (affiliation === "outcast") {
      throw new StanzaError("forbidden", { text: "banned from room" });
    }
    if (this.config.membersOnly && affiliationRank(affiliation) < affiliationRank("member")) {
      throw new StanzaError("registration-required", { text: "members only room" });
    }
    if (this.config.password && options.password !== this.config.password) {
      throw new StanzaError("not-authorized", { text: "wrong room password" });
    }
    if (this.occupants.size >= this.config.maxUsers && !this.occupants.has(nick)) {
      throw new StanzaError("service-unavailable", { text: "room is full" });
    }
    const existing = this.occupants.get(nick);
    if (existing && existing.jid && bareJid(existing.jid) !== bare) {
      throw new StanzaError("conflict", { text: "nick already in use" });
    }
    const created = this.occupants.size === 0 && affiliation === "owner";
    const occupant = new MucOccupant({
      nick,
      jid: realJid,
      affiliation,
      role: this.defaultRole(affiliation),
      show: options.show ?? null,
      status: options.status ?? null,
    });
    this.occupants.set(nick, occupant);
    const statusCodes = [110];
    if (created) statusCodes.push(201);
    return { occupant, statusCodes, history: this.historyFor(options.history) };
  }
  historyFor(request = {}) {
    if (!request) {
      return [...this.history];
    }
    let items = [...this.history];
    if (request.maxStanzas !== null && request.maxStanzas !== undefined) {
      items = items.slice(-request.maxStanzas);
    }
    if (request.maxChars) {
      let total = 0;
      const kept = [];
      for (let i = items.length - 1; i >= 0; i -= 1) {
        total += (items[i].body ?? "").length;
        if (total > request.maxChars) break;
        kept.unshift(items[i]);
      }
      items = kept;
    }
    if (request.since) {
      const since = new Date(request.since).getTime();
      items = items.filter((item) => item.stamp >= since);
    }
    if (request.seconds) {
      const cutoff = Date.now() - request.seconds * 1000;
      items = items.filter((item) => item.stamp >= cutoff);
    }
    return items;
  }
  leave(nick, options = {}) {
    const occupant = this.occupants.get(nick) ?? null;
    if (occupant) {
      this.occupants.delete(nick);
    }
    return occupant;
  }
  occupantByJid(jid) {
    const bare = bareJid(jid);
    for (const occupant of this.occupants.values()) {
      if (occupant.jid && bareJid(occupant.jid) === bare) {
        return occupant;
      }
    }
    return null;
  }
  changeNick(oldNick, newNick) {
    const occupant = this.occupants.get(oldNick);
    if (!occupant) {
      throw new StanzaError("item-not-found", { text: "occupant not found" });
    }
    if (this.occupants.has(newNick)) {
      throw new StanzaError("conflict", { text: "nick already in use" });
    }
    this.occupants.delete(oldNick);
    occupant.nick = newNick;
    this.occupants.set(newNick, occupant);
    return occupant;
  }
  setRole(nick, role) {
    if (!MUC_ROLES.includes(role)) {
      throw new Error("invalid role " + role);
    }
    const occupant = this.occupants.get(nick);
    if (!occupant) {
      throw new StanzaError("item-not-found", { text: "occupant not found" });
    }
    occupant.role = role;
    return occupant;
  }
  kick(nick, reason = null) {
    const occupant = this.occupants.get(nick);
    if (!occupant) {
      throw new StanzaError("item-not-found", { text: "occupant not found" });
    }
    occupant.role = "none";
    this.occupants.delete(nick);
    return { occupant, reason, statusCodes: [307] };
  }
  ban(jid, reason = null) {
    const bare = bareJid(jid);
    this.setAffiliation(bare, "outcast");
    const occupant = this.occupantByJid(bare);
    if (occupant) {
      occupant.role = "none";
      this.occupants.delete(occupant.nick);
    }
    return { occupant, reason, statusCodes: [301] };
  }
  setSubject(nick, subject) {
    const occupant = this.occupants.get(nick);
    if (!occupant) {
      throw new StanzaError("not-acceptable", { text: "not in room" });
    }
    if (this.config.subjectLocked && !occupant.isModerator) {
      throw new StanzaError("forbidden", { text: "subject is locked" });
    }
    this.subject = subject;
    this.subjectBy = nick;
    return this.subject;
  }
  addHistory(entry) {
    this.history.push(entry);
    if (this.history.length > this.historyLimit) {
      this.history.splice(0, this.history.length - this.historyLimit);
    }
    return entry;
  }
  postMessage(nick, body, options = {}) {
    const occupant = this.occupants.get(nick);
    if (!occupant) {
      throw new StanzaError("not-acceptable", { text: "not in room" });
    }
    if (!occupant.canSpeak) {
      throw new StanzaError("forbidden", { text: "visitors cannot speak in moderated room" });
    }
    const entry = {
      id: options.id ?? "muc-" + Date.now().toString(36) + "-" + this.history.length,
      from: this.jid + "/" + nick,
      nick,
      body,
      subject: options.subject ?? null,
      stamp: options.stamp ?? Date.now(),
      type: "groupchat",
    };
    this.addHistory(entry);
    return entry;
  }
  presenceFor(occupant, options = {}) {
    const includeJid = this.config.anonymous === "non" || options.forModerator === true;
    const item = occupant.toItemElement({ includeJid });
    if (options.actor) {
      item.append(el("actor", { jid: options.actor }));
    }
    if (options.reason) {
      item.append(el("reason", {}, [], options.reason));
    }
    const xChildren = [item];
    for (const code of options.statusCodes ?? []) {
      xChildren.push(el("status", { code: String(code) }));
    }
    return buildPresence({
      from: this.jid + "/" + occupant.nick,
      to: options.to,
      type: options.type ?? null,
      show: occupant.show,
      status: options.statusText ?? occupant.status,
      children: [el("x", { xmlns: NS.MUC_USER }, xChildren)],
    });
  }
  subjectMessage(to = null) {
    return buildMessage({
      from: this.jid,
      to,
      type: "groupchat",
      subject: this.subject,
      children: this.subjectBy ? [el("x", { xmlns: NS.MUC_USER }, [])] : [],
    });
  }
  configForm() {
    return buildForm({
      type: "form",
      formType: NS.MUC_OWNER,
      title: "Room configuration",
      fields: [
        { var: "muc#roomconfig_roomname", type: "text-single", label: "Room name", value: this.name },
        { var: "muc#roomconfig_roomdesc", type: "text-single", label: "Description", value: this.description },
        { var: "muc#roomconfig_persistentroom", type: "boolean", label: "Persistent", value: this.config.persistent },
        { var: "muc#roomconfig_membersonly", type: "boolean", label: "Members only", value: this.config.membersOnly },
        { var: "muc#roomconfig_moderatedroom", type: "boolean", label: "Moderated", value: this.config.moderated },
        { var: "muc#roomconfig_publicroom", type: "boolean", label: "Public", value: this.config.public },
        { var: "muc#roomconfig_changesubject", type: "boolean", label: "Occupants may change subject", value: !this.config.subjectLocked },
        { var: "muc#roomconfig_allowinvites", type: "boolean", label: "Allow invites", value: this.config.allowInvites },
        { var: "muc#roomconfig_maxusers", type: "text-single", label: "Maximum users", value: String(this.config.maxUsers) },
        { var: "muc#roomconfig_roomsecret", type: "text-private", label: "Password", value: this.config.password ?? "" },
      ],
    });
  }
  applyConfig(formElement) {
    const values = formValues(parseForm(formElement));
    if (values["muc#roomconfig_roomname"]) this.name = values["muc#roomconfig_roomname"];
    if (values["muc#roomconfig_roomdesc"] !== undefined) this.description = values["muc#roomconfig_roomdesc"] ?? "";
    if (values["muc#roomconfig_persistentroom"] !== undefined) this.config.persistent = Boolean(values["muc#roomconfig_persistentroom"]);
    if (values["muc#roomconfig_membersonly"] !== undefined) this.config.membersOnly = Boolean(values["muc#roomconfig_membersonly"]);
    if (values["muc#roomconfig_moderatedroom"] !== undefined) this.config.moderated = Boolean(values["muc#roomconfig_moderatedroom"]);
    if (values["muc#roomconfig_publicroom"] !== undefined) this.config.public = Boolean(values["muc#roomconfig_publicroom"]);
    if (values["muc#roomconfig_changesubject"] !== undefined) this.config.subjectLocked = !values["muc#roomconfig_changesubject"];
    if (values["muc#roomconfig_allowinvites"] !== undefined) this.config.allowInvites = Boolean(values["muc#roomconfig_allowinvites"]);
    if (values["muc#roomconfig_maxusers"]) this.config.maxUsers = Number.parseInt(values["muc#roomconfig_maxusers"], 10);
    if (values["muc#roomconfig_roomsecret"] !== undefined) {
      const secret = values["muc#roomconfig_roomsecret"];
      this.config.password = secret ? secret : null;
      this.config.passwordProtected = Boolean(secret);
    }
    this.locked = false;
    return this.config;
  }
  destroy(reason = null, alternateJid = null) {
    const destroy = el("destroy", alternateJid ? { jid: alternateJid } : {},
      reason ? [el("reason", {}, [], reason)] : []);
    this.occupants.clear();
    return el("x", { xmlns: NS.MUC_USER }, [destroy]);
  }
  info() {
    return {
      jid: this.jid,
      name: this.name,
      description: this.description,
      subject: this.subject,
      occupants: this.occupants.size,
      persistent: this.config.persistent,
      membersOnly: this.config.membersOnly,
      moderated: this.config.moderated,
      public: this.config.public,
    };
  }
}
export function buildMucJoin(roomJid, nick, options = {}) {
  const xChildren = [];
  if (options.password) {
    xChildren.push(el("password", {}, [], options.password));
  }
  if (options.history) {
    const historyAttrs = {};
    if (options.history.maxStanzas !== undefined) historyAttrs.maxstanzas = String(options.history.maxStanzas);
    if (options.history.maxChars !== undefined) historyAttrs.maxchars = String(options.history.maxChars);
    if (options.history.seconds !== undefined) historyAttrs.seconds = String(options.history.seconds);
    if (options.history.since) historyAttrs.since = options.history.since;
    xChildren.push(el("history", historyAttrs));
  }
  return buildPresence({
    to: roomJid + "/" + nick,
    show: options.show,
    status: options.status,
    id: options.id,
    children: [el("x", { xmlns: NS.MUC }, xChildren)],
  });
}
export function buildMucLeave(roomJid, nick, options = {}) {
  return buildPresence({
    to: roomJid + "/" + nick,
    type: "unavailable",
    status: options.status,
    id: options.id,
  });
}
export function buildMucMessage(roomJid, body, options = {}) {
  return buildMessage({ to: roomJid, type: "groupchat", body, id: options.id, subject: options.subject });
}
export function buildMucPrivateMessage(roomJid, nick, body, options = {}) {
  return buildMessage({ to: roomJid + "/" + nick, type: "chat", body, id: options.id });
}
export function parseMucPresence(element) {
  const presence = parsePresence(element);
  const x = element.child("x", NS.MUC_USER);
  let item = null;
  const statusCodes = [];
  if (x) {
    const itemElement = x.child("item");
    if (itemElement) {
      item = {
        affiliation: itemElement.getAttr("affiliation"),
        role: itemElement.getAttr("role"),
        jid: itemElement.getAttr("jid"),
        nick: itemElement.getAttr("nick"),
        reason: itemElement.childText("reason"),
        actor: (() => {
          const actor = itemElement.child("actor");
          return actor ? actor.getAttr("jid") : null;
        })(),
      };
    }
    for (const status of x.childrenNamed("status")) {
      statusCodes.push(Number.parseInt(status.getAttr("code"), 10));
    }
  }
  return { ...presence, mucItem: item, statusCodes, isSelf: statusCodes.includes(110) };
}
export function buildMucInvite(roomJid, invitee, options = {}) {
  const inviteChildren = [];
  if (options.reason) inviteChildren.push(el("reason", {}, [], options.reason));
  if (options.password) inviteChildren.push(el("password", {}, [], options.password));
  const invite = el("invite", { to: invitee }, inviteChildren);
  return buildMessage({
    to: roomJid,
    type: "normal",
    id: options.id,
    children: [el("x", { xmlns: NS.MUC_USER }, [invite])],
  });
}
export function buildMediatedInvite(roomJid, from, invitee, options = {}) {
  const inviteChildren = [];
  if (options.reason) inviteChildren.push(el("reason", {}, [], options.reason));
  const invite = el("invite", { from }, inviteChildren);
  return buildMessage({
    to: invitee,
    from: roomJid,
    type: "normal",
    children: [el("x", { xmlns: NS.MUC_USER }, [invite])],
  });
}
export function parseMucInvite(element) {
  const x = element.child("x", NS.MUC_USER);
  if (!x) return null;
  const invite = x.child("invite");
  const decline = x.child("decline");
  if (invite) {
    return {
      kind: "invite",
      room: element.getAttr("from"),
      from: invite.getAttr("from"),
      to: invite.getAttr("to"),
      reason: invite.childText("reason"),
      password: x.childText("password"),
    };
  }
  if (decline) {
    return {
      kind: "decline",
      room: element.getAttr("from"),
      from: decline.getAttr("from"),
      to: decline.getAttr("to"),
      reason: decline.childText("reason"),
    };
  }
  return null;
}
export function buildMucAdminQuery(roomJid, items, options = {}) {
  const itemElements = items.map((item) => {
    const attrs = {};
    if (item.nick) attrs.nick = item.nick;
    if (item.jid) attrs.jid = item.jid;
    if (item.role) attrs.role = item.role;
    if (item.affiliation) attrs.affiliation = item.affiliation;
    const children = item.reason ? [el("reason", {}, [], item.reason)] : [];
    return el("item", attrs, children);
  });
  return buildIq({
    type: "set",
    to: roomJid,
    id: options.id,
    children: [el("query", { xmlns: NS.MUC_ADMIN }, itemElements)],
  });
}
export function buildMucAffiliationListQuery(roomJid, affiliation, options = {}) {
  return buildIq({
    type: "get",
    to: roomJid,
    id: options.id,
    children: [el("query", { xmlns: NS.MUC_ADMIN }, [el("item", { affiliation })])],
  });
}
export function buildMucOwnerConfigQuery(roomJid, options = {}) {
  return buildIq({
    type: "get",
    to: roomJid,
    id: options.id,
    children: [el("query", { xmlns: NS.MUC_OWNER })],
  });
}
export function buildMucOwnerConfigSubmit(roomJid, form, options = {}) {
  return buildIq({
    type: "set",
    to: roomJid,
    id: options.id,
    children: [el("query", { xmlns: NS.MUC_OWNER }, [form])],
  });
}
export function buildMucDestroy(roomJid, options = {}) {
  const destroyAttrs = {};
  if (options.alternateJid) destroyAttrs.jid = options.alternateJid;
  const destroyChildren = options.reason ? [el("reason", {}, [], options.reason)] : [];
  return buildIq({
    type: "set",
    to: roomJid,
    id: options.id,
    children: [el("query", { xmlns: NS.MUC_OWNER }, [el("destroy", destroyAttrs, destroyChildren)])],
  });
}
export function buildUniqueRoomNameQuery(service, options = {}) {
  return buildIq({
    type: "get",
    to: service,
    id: options.id,
    children: [el("unique", { xmlns: NS.MUC_UNIQUE })],
  });
}
export class MucService {
  constructor(domain) {
    this.domain = domain;
    this.rooms = new Map();
  }
  createRoom(local, owner, options = {}) {
    const jid = local + "@" + this.domain;
    if (this.rooms.has(jid)) {
      throw new StanzaError("conflict", { text: "room already exists" });
    }
    const room = new MucRoom({ jid, owner, locked: true, ...options });
    this.rooms.set(jid, room);
    return room;
  }
  getRoom(jid) {
    return this.rooms.get(bareJid(jid)) ?? null;
  }
  getOrCreateRoom(jid, owner, options = {}) {
    const existing = this.getRoom(jid);
    if (existing) return existing;
    const parsed = Jid.parse(jid);
    return this.createRoom(parsed.local, owner, options);
  }
  destroyRoom(jid) {
    return this.rooms.delete(bareJid(jid));
  }
  publicRooms() {
    return [...this.rooms.values()].filter((room) => room.config.public);
  }
  listItems() {
    return this.publicRooms().map((room) => ({
      jid: room.jid,
      name: room.name + " (" + room.occupants.size + ")",
    }));
  }
}
