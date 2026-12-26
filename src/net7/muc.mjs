import { el } from "./xml.mjs";
import { NS, makeMessage, makePresence, dataForm, parseDataForm } from "./stanza.mjs";
import { bareJid, parseJid, roomJid } from "./jid.mjs";
export const MUC_ROLES = ["none", "visitor", "participant", "moderator"];
export const MUC_AFFILIATIONS = ["outcast", "none", "member", "admin", "owner"];
export class MucError extends Error {
  constructor(condition, message = condition) {
    super(message);
    this.name = "MucError";
    this.condition = condition;
  }
}
export class Occupant {
  constructor(realJid, nick, role, affiliation) {
    this.realJid = parseJid(realJid).full;
    this.bareJid = bareJid(realJid);
    this.nick = nick;
    this.role = role;
    this.affiliation = affiliation;
    this.show = "";
    this.status = "";
    this.joinedAt = new Date();
  }
  roomJid(roomBare) {
    return `${roomBare}/${this.nick}`;
  }
  itemElement(includeRealJid = false) {
    const attrs = { affiliation: this.affiliation, role: this.role, nick: this.nick };
    if (includeRealJid) attrs.jid = this.realJid;
    return el("item", attrs);
  }
}
export class MucRoom {
  constructor(localpart, serviceDomain, options = {}) {
    this.jid = roomJid(localpart, serviceDomain).bare;
    this.localpart = localpart;
    this.service = serviceDomain;
    this.name = options.name ?? localpart;
    this.description = options.description ?? "";
    this.topic = options.topic ?? "";
    this.topicSetter = "";
    this.topicSetAt = null;
    this.password = options.password ?? "";
    this.membersOnly = options.membersOnly ?? false;
    this.moderated = options.moderated ?? false;
    this.anonymous = options.anonymous ?? true;
    this.persistent = options.persistent ?? false;
    this.public = options.public ?? true;
    this.maxOccupants = options.maxOccupants ?? 0;
    this.historyMax = options.historyMax ?? 20;
    this.occupants = new Map();
    this.affiliations = new Map();
    this.history = [];
    this.createdAt = new Date();
    this.locked = options.locked ?? false;
    if (options.owner) this.affiliations.set(bareJid(options.owner), "owner");
  }
  affiliationOf(jid) {
    return this.affiliations.get(bareJid(jid)) ?? "none";
  }
  occupantByNick(nick) {
    return this.occupants.get(nick) ?? null;
  }
  occupantByJid(jid) {
    const full = parseJid(jid).full;
    for (const occupant of this.occupants.values()) {
      if (occupant.realJid === full) return occupant;
    }
    return null;
  }
  defaultRole(affiliation) {
    if (affiliation === "owner" || affiliation === "admin") return "moderator";
    if (affiliation === "member") return "participant";
    return this.moderated ? "visitor" : "participant";
  }
  join(realJid, nick, options = {}) {
    if (!nick) throw new MucError("jid-malformed", "nick required");
    const affiliation = this.affiliationOf(realJid);
    if (affiliation === "outcast") throw new MucError("forbidden", "banned from room");
    if (this.password && options.password !== this.password && affiliation !== "owner") {
      throw new MucError("not-authorized", "room password required");
    }
    if (this.membersOnly && affiliation === "none") {
      throw new MucError("registration-required", "members-only room");
    }
    if (this.maxOccupants > 0 && this.occupants.size >= this.maxOccupants) {
      throw new MucError("service-unavailable", "room full");
    }
    const existing = this.occupants.get(nick);
    if (existing && existing.realJid !== parseJid(realJid).full) {
      throw new MucError("conflict", "nick in use");
    }
    const isNewRoom = this.occupants.size === 0 && this.affiliations.size === 0;
    let effectiveAffiliation = affiliation;
    if (isNewRoom) {
      effectiveAffiliation = "owner";
      this.affiliations.set(bareJid(realJid), "owner");
    }
    const occupant = existing ?? new Occupant(
      realJid,
      nick,
      this.defaultRole(effectiveAffiliation),
      effectiveAffiliation,
    );
    occupant.affiliation = effectiveAffiliation;
    if (options.show) occupant.show = options.show;
    if (options.status) occupant.status = options.status;
    this.occupants.set(nick, occupant);
    return { occupant, created: isNewRoom, statusCodes: isNewRoom ? [201, 110] : [110] };
  }
  leave(nick, status = "") {
    const occupant = this.occupants.get(nick);
    if (!occupant) return null;
    this.occupants.delete(nick);
    return { occupant, status };
  }
  changeNick(oldNick, newNick) {
    const occupant = this.occupants.get(oldNick);
    if (!occupant) throw new MucError("item-not-found", "not in room");
    if (this.occupants.has(newNick)) throw new MucError("conflict", "nick in use");
    this.occupants.delete(oldNick);
    occupant.nick = newNick;
    this.occupants.set(newNick, occupant);
    return occupant;
  }
  setRole(actorNick, targetNick, role, reason = "") {
    if (!MUC_ROLES.includes(role)) throw new MucError("bad-request", "unknown role");
    const actor = this.requireModerator(actorNick);
    const target = this.occupants.get(targetNick);
    if (!target) throw new MucError("item-not-found", "target not in room");
    if (target.affiliation === "owner" && actor.affiliation !== "owner") {
      throw new MucError("not-allowed", "cannot change owner role");
    }
    if (role === "none") {
      this.occupants.delete(targetNick);
      return { occupant: target, kicked: true, reason, statusCodes: [307] };
    }
    target.role = role;
    return { occupant: target, kicked: false, reason, statusCodes: [] };
  }
  kick(actorNick, targetNick, reason = "") {
    return this.setRole(actorNick, targetNick, "none", reason);
  }
  setAffiliation(actorBareJid, targetJid, affiliation, reason = "") {
    if (!MUC_AFFILIATIONS.includes(affiliation)) throw new MucError("bad-request", "unknown affiliation");
    const actorAffiliation = this.affiliationOf(actorBareJid);
    if (actorAffiliation !== "owner" && actorAffiliation !== "admin") {
      throw new MucError("forbidden", "admin or owner required");
    }
    const targetBare = bareJid(targetJid);
    const targetCurrent = this.affiliationOf(targetBare);
    if (targetCurrent === "owner" && actorAffiliation !== "owner") {
      throw new MucError("not-allowed", "cannot change owner affiliation");
    }
    if (affiliation === "none") this.affiliations.delete(targetBare);
    else this.affiliations.set(targetBare, affiliation);
    const affected = [];
    for (const occupant of [...this.occupants.values()]) {
      if (occupant.bareJid !== targetBare) continue;
      occupant.affiliation = affiliation;
      if (affiliation === "outcast") {
        this.occupants.delete(occupant.nick);
        affected.push({ occupant, removed: true, statusCodes: [301], reason });
      } else {
        occupant.role = this.defaultRole(affiliation);
        affected.push({ occupant, removed: false, statusCodes: [], reason });
      }
    }
    return affected;
  }
  ban(actorBareJid, targetJid, reason = "") {
    return this.setAffiliation(actorBareJid, targetJid, "outcast", reason);
  }
  unban(actorBareJid, targetJid) {
    if (this.affiliationOf(targetJid) !== "outcast") return [];
    return this.setAffiliation(actorBareJid, targetJid, "none");
  }
  requireModerator(nick) {
    const actor = this.occupants.get(nick);
    if (!actor) throw new MucError("item-not-found", "actor not in room");
    if (actor.role !== "moderator") throw new MucError("forbidden", "moderator required");
    return actor;
  }
  setTopic(actorNick, topic) {
    const actor = this.occupants.get(actorNick);
    if (!actor) throw new MucError("item-not-found", "not in room");
    if (actor.role === "visitor") throw new MucError("forbidden", "visitors cannot set topic");
    this.topic = topic;
    this.topicSetter = actorNick;
    this.topicSetAt = new Date();
    return this.topicMessage();
  }
  topicMessage() {
    return makeMessage({
      from: this.jid,
      type: "groupchat",
      subject: this.topic,
      children: [],
    });
  }
  canSpeak(nick) {
    const occupant = this.occupants.get(nick);
    return Boolean(occupant && occupant.role !== "visitor" && occupant.role !== "none");
  }
  addHistory(message) {
    this.history.push(message.clone());
    while (this.history.length > this.historyMax) this.history.shift();
    return message;
  }
  historyMessages(maxStanzas = 20) {
    return this.history.slice(-maxStanzas).map((message) => message.clone());
  }
  presenceFor(occupant, options = {}) {
    const statusCodes = options.statusCodes ?? [];
    const item = occupant.itemElement(!this.anonymous || options.includeRealJid);
    if (options.reason) item.append(el("reason", {}, options.reason));
    if (options.actorNick) item.append(el("actor", { nick: options.actorNick }));
    const xChildren = [item];
    for (const code of statusCodes) xChildren.push(el("status", { code: String(code) }));
    const presenceOptions = {
      from: occupant.roomJid(this.jid),
      children: [el("x", { xmlns: NS.mucUser }, xChildren)],
    };
    if (options.to) presenceOptions.to = options.to;
    if (options.type) presenceOptions.type = options.type;
    if (occupant.show) presenceOptions.show = occupant.show;
    if (occupant.status || options.status) presenceOptions.status = options.status ?? occupant.status;
    return makePresence(presenceOptions);
  }
  configForm() {
    return dataForm("form", [
      { var: "FORM_TYPE", type: "hidden", value: `${NS.muc}#roomconfig` },
      { var: "muc#roomconfig_roomname", value: this.name },
      { var: "muc#roomconfig_roomdesc", value: this.description },
      { var: "muc#roomconfig_persistentroom", type: "boolean", value: this.persistent ? "1" : "0" },
      { var: "muc#roomconfig_publicroom", type: "boolean", value: this.public ? "1" : "0" },
      { var: "muc#roomconfig_membersonly", type: "boolean", value: this.membersOnly ? "1" : "0" },
      { var: "muc#roomconfig_moderatedroom", type: "boolean", value: this.moderated ? "1" : "0" },
      { var: "muc#roomconfig_passwordprotectedroom", type: "boolean", value: this.password ? "1" : "0" },
      { var: "muc#roomconfig_roomsecret", value: this.password },
      { var: "muc#roomconfig_maxusers", value: String(this.maxOccupants) },
    ], "Room configuration");
  }
  applyConfig(form, actorBareJid) {
    if (this.affiliationOf(actorBareJid) !== "owner") {
      throw new MucError("forbidden", "owner required for room config");
    }
    const fields = parseDataForm(form);
    const bool = (name) => ["1", "true"].includes(fields.get(name)?.value ?? "");
    if (fields.has("muc#roomconfig_roomname")) this.name = fields.get("muc#roomconfig_roomname").value;
    if (fields.has("muc#roomconfig_roomdesc")) this.description = fields.get("muc#roomconfig_roomdesc").value;
    if (fields.has("muc#roomconfig_persistentroom")) this.persistent = bool("muc#roomconfig_persistentroom");
    if (fields.has("muc#roomconfig_publicroom")) this.public = bool("muc#roomconfig_publicroom");
    if (fields.has("muc#roomconfig_membersonly")) this.membersOnly = bool("muc#roomconfig_membersonly");
    if (fields.has("muc#roomconfig_moderatedroom")) this.moderated = bool("muc#roomconfig_moderatedroom");
    if (fields.has("muc#roomconfig_roomsecret")) this.password = fields.get("muc#roomconfig_roomsecret").value;
    if (fields.has("muc#roomconfig_maxusers")) {
      this.maxOccupants = Number.parseInt(fields.get("muc#roomconfig_maxusers").value, 10) || 0;
    }
    this.locked = false;
    return this;
  }
  discoInfo() {
    const features = [NS.muc, NS.mam, "muc_persistent", "muc_public"];
    if (this.membersOnly) features.push("muc_membersonly");
    if (this.moderated) features.push("muc_moderated");
    if (this.password) features.push("muc_passwordprotected");
    if (this.anonymous) features.push("muc_semianonymous");
    return {
      identities: [{ category: "conference", type: "text", name: this.name, "xml:lang": "" }],
      features,
      forms: [],
    };
  }
}
export class MucService {
  constructor(serviceDomain) {
    this.domain = parseJid(serviceDomain).domain;
    this.rooms = new Map();
  }
  roomJid(localpart) {
    return roomJid(localpart, this.domain).bare;
  }
  getOrCreate(localpart, options = {}) {
    const bare = this.roomJid(localpart);
    let room = this.rooms.get(bare);
    if (!room) {
      room = new MucRoom(localpart, this.domain, options);
      this.rooms.set(bare, room);
    }
    return room;
  }
  getRoom(jid) {
    return this.rooms.get(bareJid(jid)) ?? null;
  }
  isRoomJid(jid) {
    try {
      return parseJid(jid).domain === this.domain;
    } catch {
      return false;
    }
  }
  listRooms() {
    return [...this.rooms.values()]
      .filter((room) => room.public)
      .map((room) => ({ jid: room.jid, name: `${room.name} (${room.occupants.size})` }));
  }
  destroyRoom(jid, actorBareJid, reason = "", alternateJid = "") {
    const room = this.getRoom(jid);
    if (!room) return null;
    if (room.affiliationOf(actorBareJid) !== "owner") throw new MucError("forbidden", "owner required");
    this.rooms.delete(room.jid);
    return { room, reason, alternateJid };
  }
  uniqueRoomName() {
    return `room-${Date.now().toString(36)}-${this.rooms.size + 1}`;
  }
}
export function mucJoinPresence(roomBareJid, nick, options = {}) {
  const xChildren = [];
  if (options.password) xChildren.push(el("password", {}, options.password));
  const historyAttrs = {};
  if (options.maxStanzas !== undefined) historyAttrs.maxstanzas = String(options.maxStanzas);
  if (options.maxChars !== undefined) historyAttrs.maxchars = String(options.maxChars);
  if (options.seconds !== undefined) historyAttrs.seconds = String(options.seconds);
  if (options.since) historyAttrs.since = options.since;
  if (Object.keys(historyAttrs).length > 0) xChildren.push(el("history", historyAttrs));
  return makePresence({
    to: `${bareJid(roomBareJid)}/${nick}`,
    show: options.show,
    status: options.status,
    children: [el("x", { xmlns: NS.muc }, xChildren)],
  });
}
export function parseMucUserPresence(presence) {
  const x = presence.child("x", NS.mucUser);
  if (!x) return null;
  const item = x.child("item");
  return {
    affiliation: item?.getAttr("affiliation") ?? "",
    role: item?.getAttr("role") ?? "",
    nick: item?.getAttr("nick") ?? "",
    jid: item?.getAttr("jid") ?? "",
    reason: item?.child("reason")?.text ?? "",
    actorNick: item?.child("actor")?.getAttr("nick") ?? "",
    statusCodes: x.childrenNamed("status").map((s) => Number.parseInt(s.getAttr("code"), 10)),
  };
}
