import { VirtualClock } from "./clock.mjs";
export class SessionError extends Error {
  constructor(message, code = "ESESSION") {
    super(message);
    this.name = "SessionError";
    this.code = code;
  }
}
export const SESSION_TYPES = Object.freeze(["tty", "x11", "wayland", "ssh", "serial", "unspecified"]);
export const SESSION_CLASSES = Object.freeze(["user", "greeter", "lock-screen", "background", "manager"]);
export class UserDirectory {
  #users = new Map();
  #groups = new Map();
  addUser(spec = {}) {
    if (!spec.name || typeof spec.name !== "string") {
      throw new SessionError("user needs a name", "EINVAL");
    }
    if (this.#users.has(spec.name)) {
      throw new SessionError(`user exists: ${spec.name}`, "EEXIST");
    }
    const uid = spec.uid ?? this.#nextUid();
    for (const user of this.#users.values()) {
      if (user.uid === uid) throw new SessionError(`uid in use: ${uid}`, "EEXIST");
    }
    const user = {
      name: spec.name,
      uid,
      gid: spec.gid ?? uid,
      gecos: spec.gecos ?? "",
      home: spec.home ?? `/home/${spec.name}`,
      shell: spec.shell ?? "/bin/bash",
      system: spec.system ?? uid < 1000,
      locked: spec.locked ?? false,
      groups: [...(spec.groups ?? [])],
      createdAt: spec.createdAt ?? null,
    };
    this.#users.set(user.name, user);
    for (const group of user.groups) this.#ensureGroup(group).members.add(user.name);
    return { ...user, groups: [...user.groups] };
  }
  #nextUid() {
    let uid = 1000;
    const used = new Set([...this.#users.values()].map((user) => user.uid));
    while (used.has(uid)) uid += 1;
    return uid;
  }
  #ensureGroup(name) {
    if (!this.#groups.has(name)) {
      this.#groups.set(name, { name, gid: 1000 + this.#groups.size, members: new Set() });
    }
    return this.#groups.get(name);
  }
  addGroup(name, gid = null) {
    if (this.#groups.has(name)) throw new SessionError(`group exists: ${name}`, "EEXIST");
    const group = { name, gid: gid ?? 1000 + this.#groups.size, members: new Set() };
    this.#groups.set(name, group);
    return { name, gid: group.gid, members: [] };
  }
  getUser(name) {
    const user = this.#users.get(name);
    return user ? { ...user, groups: [...user.groups] } : null;
  }
  getUserByUid(uid) {
    for (const user of this.#users.values()) {
      if (user.uid === uid) return { ...user, groups: [...user.groups] };
    }
    return null;
  }
  requireUser(name) {
    const user = this.#users.get(name);
    if (!user) throw new SessionError(`no such user: ${name}`, "ENOENT");
    return user;
  }
  listUsers(options = {}) {
    let users = [...this.#users.values()];
    if (options.system !== undefined) users = users.filter((u) => u.system === options.system);
    return users
      .sort((a, b) => a.uid - b.uid)
      .map((user) => ({ ...user, groups: [...user.groups] }));
  }
  removeUser(name) {
    const user = this.requireUser(name);
    for (const group of this.#groups.values()) group.members.delete(name);
    this.#users.delete(name);
    return { ...user };
  }
  setLocked(name, locked) {
    const user = this.requireUser(name);
    user.locked = Boolean(locked);
    return this.getUser(name);
  }
  addToGroup(userName, groupName) {
    const user = this.requireUser(userName);
    const group = this.#ensureGroup(groupName);
    group.members.add(userName);
    if (!user.groups.includes(groupName)) user.groups.push(groupName);
    return this.getUser(userName);
  }
  removeFromGroup(userName, groupName) {
    const user = this.requireUser(userName);
    this.#groups.get(groupName)?.members.delete(userName);
    user.groups = user.groups.filter((group) => group !== groupName);
    return this.getUser(userName);
  }
  listGroups() {
    return [...this.#groups.values()].map((group) => ({
      name: group.name,
      gid: group.gid,
      members: [...group.members].sort(),
    }));
  }
  isInGroup(userName, groupName) {
    const user = this.#users.get(userName);
    return Boolean(user && user.groups.includes(groupName));
  }
  parsePasswd(text) {
    let added = 0;
    for (const line of String(text).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const fields = trimmed.split(":");
      if (fields.length < 7) throw new SessionError(`bad passwd line: ${line}`, "EINVAL");
      const [name, , uid, gid, gecos, home, shell] = fields;
      if (this.#users.has(name)) continue;
      this.addUser({
        name, uid: Number(uid), gid: Number(gid), gecos, home, shell,
      });
      added += 1;
    }
    return added;
  }
  toPasswd() {
    return this.listUsers()
      .map((u) => `${u.name}:x:${u.uid}:${u.gid}:${u.gecos}:${u.home}:${u.shell}`)
      .join("\n") + "\n";
  }
}
export class SessionManager {
  #clock;
  #directory;
  #sessions = new Map();
  #seats = new Map();
  #nextSessionId = 1;
  #inhibitors = new Map();
  #nextInhibitorId = 1;
  #journal;
  #listeners = new Set();
  #idleTimeoutMs;
  constructor(clock, directory, options = {}) {
    if (!(clock instanceof VirtualClock)) throw new SessionError("needs a VirtualClock", "EINVAL");
    this.#clock = clock;
    this.#directory = directory ?? new UserDirectory();
    this.#journal = options.journal ?? null;
    this.#idleTimeoutMs = options.idleTimeoutMs ?? 15 * 60000;
    this.addSeat("seat0", { canGraphical: true, canTty: true });
  }
  get directory() {
    return this.#directory;
  }
  onEvent(listener) {
    if (typeof listener !== "function") throw new SessionError("listener must be a function", "EINVAL");
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  #emit(type, session, detail = {}) {
    const event = { type, sessionId: session?.id ?? null, user: session?.user ?? null, time: this.#clock.now(), ...detail };
    for (const listener of [...this.#listeners]) listener(event);
    if (this.#journal) {
      this.#journal.log("info", `session ${event.sessionId}: ${type}`, { UNIT: "systemd-logind.service" });
    }
  }
  addSeat(name, capabilities = {}) {
    if (this.#seats.has(name)) throw new SessionError(`seat exists: ${name}`, "EEXIST");
    const seat = {
      name,
      canGraphical: capabilities.canGraphical ?? false,
      canTty: capabilities.canTty ?? false,
      activeSessionId: null,
      createdAt: this.#clock.now(),
    };
    this.#seats.set(name, seat);
    return { ...seat };
  }
  listSeats() {
    return [...this.#seats.values()].map((seat) => ({ ...seat }));
  }
  createSession(spec = {}) {
    const user = this.#directory.requireUser(spec.user);
    if (user.locked) throw new SessionError(`user account is locked: ${spec.user}`, "EPERM");
    const type = spec.type ?? "tty";
    if (!SESSION_TYPES.includes(type)) throw new SessionError(`bad session type: ${type}`, "EINVAL");
    const sessionClass = spec.class ?? "user";
    if (!SESSION_CLASSES.includes(sessionClass)) {
      throw new SessionError(`bad session class: ${sessionClass}`, "EINVAL");
    }
    const seatName = spec.seat ?? "seat0";
    const seat = this.#seats.get(seatName);
    if (!seat && type !== "ssh") throw new SessionError(`no such seat: ${seatName}`, "ENOENT");
    const id = String(this.#nextSessionId++);
    const session = {
      id,
      user: user.name,
      uid: user.uid,
      type,
      class: sessionClass,
      seat: type === "ssh" ? null : seatName,
      tty: spec.tty ?? null,
      display: spec.display ?? null,
      remote: spec.remote ?? type === "ssh",
      remoteHost: spec.remoteHost ?? null,
      leaderPid: spec.leaderPid ?? null,
      state: "active",
      active: false,
      locked: false,
      idle: false,
      createdAt: this.#clock.now(),
      lastActivityAt: this.#clock.now(),
      idleSince: null,
      scope: `session-${id}.scope`,
      environment: { ...(spec.environment ?? {}) },
    };
    this.#sessions.set(id, session);
    if (seat && sessionClass === "user") this.activateSession(id);
    this.#emit("created", session);
    return this.#summary(session);
  }
  #session(id) {
    const session = this.#sessions.get(String(id));
    if (!session) throw new SessionError(`no such session: ${id}`, "ENOENT");
    return session;
  }
  #summary(session) {
    return {
      ...session,
      environment: { ...session.environment },
      idleForMs: session.idle && session.idleSince !== null
        ? this.#clock.now() - session.idleSince
        : 0,
      ageMs: this.#clock.now() - session.createdAt,
    };
  }
  getSession(id) {
    return this.#summary(this.#session(id));
  }
  listSessions(filter = {}) {
    let sessions = [...this.#sessions.values()];
    if (filter.user) sessions = sessions.filter((s) => s.user === filter.user);
    if (filter.state) sessions = sessions.filter((s) => s.state === filter.state);
    if (filter.seat) sessions = sessions.filter((s) => s.seat === filter.seat);
    if (filter.active !== undefined) sessions = sessions.filter((s) => s.active === filter.active);
    return sessions.map((session) => this.#summary(session));
  }
  activateSession(id) {
    const session = this.#session(id);
    if (session.state !== "active") {
      throw new SessionError(`session not active: ${id}`, "EINVAL");
    }
    if (session.seat) {
      const seat = this.#seats.get(session.seat);
      for (const other of this.#sessions.values()) {
        if (other.seat === session.seat) other.active = false;
      }
      seat.activeSessionId = session.id;
    }
    session.active = true;
    this.#emit("activated", session);
    return this.#summary(session);
  }
  lockSession(id) {
    const session = this.#session(id);
    session.locked = true;
    this.#emit("locked", session);
    return this.#summary(session);
  }
  unlockSession(id) {
    const session = this.#session(id);
    session.locked = false;
    this.touchSession(id);
    this.#emit("unlocked", session);
    return this.#summary(session);
  }
  lockAll() {
    let count = 0;
    for (const session of this.#sessions.values()) {
      if (session.state === "active" && !session.locked) {
        session.locked = true;
        count += 1;
      }
    }
    return count;
  }
  touchSession(id) {
    const session = this.#session(id);
    session.lastActivityAt = this.#clock.now();
    if (session.idle) {
      session.idle = false;
      session.idleSince = null;
      this.#emit("idle-ended", session);
    }
    return this.#summary(session);
  }
  checkIdle() {
    const now = this.#clock.now();
    const newlyIdle = [];
    for (const session of this.#sessions.values()) {
      if (session.state !== "active" || session.idle) continue;
      if (now - session.lastActivityAt >= this.#idleTimeoutMs) {
        session.idle = true;
        session.idleSince = session.lastActivityAt + this.#idleTimeoutMs;
        newlyIdle.push(session.id);
        this.#emit("idle", session);
      }
    }
    return newlyIdle;
  }
  terminateSession(id) {
    const session = this.#session(id);
    session.state = "closing";
    session.active = false;
    if (session.seat) {
      const seat = this.#seats.get(session.seat);
      if (seat && seat.activeSessionId === session.id) {
        seat.activeSessionId = null;
        const next = [...this.#sessions.values()]
          .filter((s) => s.seat === session.seat && s.state === "active" && s.id !== session.id)
          .pop();
        if (next) this.activateSession(next.id);
      }
    }
    this.#sessions.delete(session.id);
    this.#emit("terminated", session);
    return { id: session.id, user: session.user, terminated: true };
  }
  terminateUser(userName) {
    this.#directory.requireUser(userName);
    const ids = [...this.#sessions.values()]
      .filter((session) => session.user === userName)
      .map((session) => session.id);
    for (const id of ids) this.terminateSession(id);
    return ids;
  }
  sessionsForUser(userName) {
    return this.listSessions({ user: userName });
  }
  userState(userName) {
    const sessions = this.sessionsForUser(userName);
    if (sessions.length === 0) return "offline";
    if (sessions.some((s) => s.active)) return "active";
    if (sessions.some((s) => s.class === "background")) return "lingering";
    return "online";
  }
  inhibit(spec = {}) {
    const what = spec.what ?? "sleep";
    const valid = ["shutdown", "sleep", "idle", "handle-power-key", "handle-suspend-key", "handle-lid-switch"];
    const parts = String(what).split(":").filter(Boolean);
    for (const part of parts) {
      if (!valid.includes(part)) throw new SessionError(`bad inhibitor what: ${part}`, "EINVAL");
    }
    const mode = spec.mode ?? "block";
    if (!["block", "delay"].includes(mode)) {
      throw new SessionError(`bad inhibitor mode: ${mode}`, "EINVAL");
    }
    const id = this.#nextInhibitorId++;
    const inhibitor = {
      id,
      what: parts,
      who: spec.who ?? "unknown",
      why: spec.why ?? "",
      mode,
      uid: spec.uid ?? null,
      pid: spec.pid ?? null,
      createdAt: this.#clock.now(),
    };
    this.#inhibitors.set(id, inhibitor);
    return { ...inhibitor, what: [...parts] };
  }
  releaseInhibitor(id) {
    return this.#inhibitors.delete(id);
  }
  listInhibitors() {
    return [...this.#inhibitors.values()].map((i) => ({ ...i, what: [...i.what] }));
  }
  isInhibited(what) {
    const blockers = this.listInhibitors().filter(
      (inhibitor) => inhibitor.mode === "block" && inhibitor.what.includes(what),
    );
    const delayers = this.listInhibitors().filter(
      (inhibitor) => inhibitor.mode === "delay" && inhibitor.what.includes(what),
    );
    return { blocked: blockers.length > 0, blockers, delayers };
  }
  canPowerAction(action) {
    const what = action === "poweroff" || action === "reboot" ? "shutdown" : "sleep";
    const check = this.isInhibited(what);
    return {
      action,
      allowed: !check.blocked,
      blockers: check.blockers.map((b) => b.who),
      delayedBy: check.delayers.map((d) => d.who),
    };
  }
  stats() {
    const sessions = [...this.#sessions.values()];
    const users = new Set(sessions.map((s) => s.user));
    return {
      sessions: sessions.length,
      activeSessions: sessions.filter((s) => s.active).length,
      lockedSessions: sessions.filter((s) => s.locked).length,
      idleSessions: sessions.filter((s) => s.idle).length,
      usersOnline: users.size,
      seats: this.#seats.size,
      inhibitors: this.#inhibitors.size,
    };
  }
}
