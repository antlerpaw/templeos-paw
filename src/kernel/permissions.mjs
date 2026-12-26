// Users, groups, POSIX-style mode bits, ACLs and capabilities.
import { kerr, assertInteger, assertNonEmptyString, assertOneOf } from "./errors.mjs";
import { hashPassword, timingSafeEqual, fnv1a32 } from "./checksum.mjs";
export const PERM = Object.freeze({ EXECUTE: 1, WRITE: 2, READ: 4 });
export const ACTIONS = Object.freeze(["read", "write", "execute"]);
const ACTION_BIT = { read: PERM.READ, write: PERM.WRITE, execute: PERM.EXECUTE };
export const CAPABILITIES = Object.freeze([
  "CAP_SYS_ADMIN", "CAP_KILL", "CAP_CHOWN", "CAP_DAC_OVERRIDE",
  "CAP_NET_BIND", "CAP_SYS_TIME", "CAP_AUDIT", "CAP_MKNOD",
]);
const NAME_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
export function parseMode(mode) {
  if (typeof mode === "number") {
    assertInteger(mode, "mode", { min: 0, max: 0o7777 });
    return mode;
  }
  if (typeof mode === "string") {
    if (/^[0-7]{3,4}$/.test(mode)) return parseInt(mode, 8);
    if (/^[rwx-]{9}$/.test(mode)) {
      let bits = 0;
      const weights = [0o400, 0o200, 0o100, 0o040, 0o020, 0o010, 0o004, 0o002, 0o001];
      const chars = "rwxrwxrwx";
      for (let i = 0; i < 9; i++) {
        if (mode[i] === chars[i]) bits |= weights[i];
        else if (mode[i] !== "-") throw kerr("EINVAL", `bad mode string ${mode}`);
      }
      return bits;
    }
    // Symbolic clauses: u+rwx,g-w,o=r,a+x (comma separated, applied to base 0
    // unless a base is supplied via applySymbolicMode).
    if (/^[ugoa]*[+\-=][rwx]*$/.test(mode)) return applySymbolicMode(0, mode);
  }
  throw kerr("EINVAL", `unparsable mode ${JSON.stringify(mode)}`);
}
export function formatMode(mode) {
  const bits = parseMode(mode);
  const chars = "rwxrwxrwx";
  let out = "";
  for (let i = 0; i < 9; i++) out += bits & (1 << (8 - i)) ? chars[i] : "-";
  if (bits & 0o4000) out = `${out.slice(0, 2)}${bits & 0o100 ? "s" : "S"}${out.slice(3)}`;
  if (bits & 0o2000) out = `${out.slice(0, 5)}${bits & 0o010 ? "s" : "S"}${out.slice(6)}`;
  if (bits & 0o1000) out = `${out.slice(0, 8)}${bits & 0o001 ? "t" : "T"}`;
  return out;
}
export function applySymbolicMode(base, spec) {
  let mode = parseMode(base);
  for (const clause of String(spec).split(",")) {
    const m = clause.trim().match(/^([ugoa]*)([+\-=])([rwx]*)$/);
    if (!m) throw kerr("EINVAL", `bad symbolic mode clause ${clause}`);
    const who = m[1] === "" ? "a" : m[1];
    let permBits = 0;
    for (const c of m[3]) permBits |= c === "r" ? 4 : c === "w" ? 2 : 1;
    const classes = [];
    if (who.includes("a") || who.includes("u")) classes.push(6);
    if (who.includes("a") || who.includes("g")) classes.push(3);
    if (who.includes("a") || who.includes("o")) classes.push(0);
    for (const shift of classes) {
      if (m[2] === "+") mode |= permBits << shift;
      else if (m[2] === "-") mode &= ~(permBits << shift);
      else mode = (mode & ~(0o7 << shift)) | (permBits << shift);
    }
  }
  return mode & 0o7777;
}
export function modeAllows(mode, klass, action) {
  assertOneOf(klass, ["owner", "group", "other"], "class");
  assertOneOf(action, ACTIONS, "action");
  const shift = klass === "owner" ? 6 : klass === "group" ? 3 : 0;
  return ((parseMode(mode) >> shift) & ACTION_BIT[action]) !== 0;
}
export class PermissionManager {
  constructor() {
    this.users = new Map();       // uid -> user record
    this.usersByName = new Map(); // name -> uid
    this.groups = new Map();      // gid -> group record
    this.groupsByName = new Map();
    this.nextUid = 1000;
    this.nextGid = 1000;
    this.auditLog = [];
    this._saltCounter = 0;
    this.createGroup("root", { gid: 0 });
    this.createGroup("wheel", { gid: 10 });
    this.createGroup("users", { gid: 100 });
    this.createUser("root", { uid: 0, primaryGid: 0, groups: ["wheel"], home: "/root", shell: "/bin/pawsh", capabilities: [...CAPABILITIES] });
  }
  _audit(event, detail) {
    this.auditLog.push({ seq: this.auditLog.length + 1, event, detail });
    if (this.auditLog.length > 4096) this.auditLog.splice(0, this.auditLog.length - 4096);
  }
  _validateName(name, kind) {
    assertNonEmptyString(name, `${kind} name`, 32);
    if (!NAME_RE.test(name)) throw kerr("EINVAL", `${kind} name ${name} must match ${NAME_RE}`);
    return name;
  }
  createGroup(name, { gid = undefined } = {}) {
    this._validateName(name, "group");
    if (this.groupsByName.has(name)) throw kerr("EEXIST", `group ${name}`);
    const id = gid === undefined ? this.nextGid++ : assertInteger(gid, "gid", { min: 0 });
    if (this.groups.has(id)) throw kerr("EEXIST", `gid ${id}`);
    if (id >= this.nextGid) this.nextGid = id + 1;
    const group = { gid: id, name, members: new Set() };
    this.groups.set(id, group);
    this.groupsByName.set(name, id);
    this._audit("group.create", name);
    return this._groupView(group);
  }
  createUser(name, opts = {}) {
    this._validateName(name, "user");
    if (this.usersByName.has(name)) throw kerr("EEXIST", `user ${name}`);
    const uid = opts.uid === undefined ? this.nextUid++ : assertInteger(opts.uid, "uid", { min: 0 });
    if (this.users.has(uid)) throw kerr("EEXIST", `uid ${uid}`);
    if (uid >= this.nextUid) this.nextUid = uid + 1;
    let primaryGid = opts.primaryGid;
    if (primaryGid === undefined) {
      // Conventional private group named after the user when possible.
      if (!this.groupsByName.has(name)) this.createGroup(name);
      primaryGid = this.groupsByName.get(name);
    }
    if (!this.groups.has(primaryGid)) throw kerr("ENOENT", `primary gid ${primaryGid}`);
    const caps = opts.capabilities ?? [];
    for (const c of caps) assertOneOf(c, CAPABILITIES, "capability");
    const user = {
      uid, name, primaryGid,
      groups: new Set([primaryGid]),
      home: opts.home ?? `/home/${name}`,
      shell: opts.shell ?? "/bin/pawsh",
      disabled: false,
      capabilities: new Set(caps),
      passwordHash: null, salt: null,
      createdSeq: this.auditLog.length + 1,
      loginCount: 0, failedLogins: 0,
    };
    this.users.set(uid, user);
    this.usersByName.set(name, uid);
    this.groups.get(primaryGid).members.add(uid);
    for (const g of opts.groups ?? []) this.addUserToGroup(name, g);
    if (opts.password !== undefined) this.setPassword(name, opts.password);
    this._audit("user.create", name);
    return this._userView(user);
  }
  _userView(u) {
    return {
      uid: u.uid, name: u.name, primaryGid: u.primaryGid,
      groups: [...u.groups].sort((a, b) => a - b),
      groupNames: [...u.groups].map((g) => this.groups.get(g)?.name).filter(Boolean).sort(),
      home: u.home, shell: u.shell, disabled: u.disabled,
      capabilities: [...u.capabilities].sort(),
      hasPassword: u.passwordHash !== null,
      loginCount: u.loginCount, failedLogins: u.failedLogins,
    };
  }
  _groupView(g) {
    return { gid: g.gid, name: g.name, members: [...g.members].sort((a, b) => a - b),
      memberNames: [...g.members].map((u) => this.users.get(u)?.name).filter(Boolean).sort() };
  }
  resolveUser(ref) {
    const uid = typeof ref === "number" ? ref : this.usersByName.get(ref);
    const user = uid === undefined ? undefined : this.users.get(uid);
    if (!user) throw kerr("ENOENT", `user ${ref}`);
    return user;
  }
  resolveGroup(ref) {
    const gid = typeof ref === "number" ? ref : this.groupsByName.get(ref);
    const group = gid === undefined ? undefined : this.groups.get(gid);
    if (!group) throw kerr("ENOENT", `group ${ref}`);
    return group;
  }
  getUser(ref) { return this._userView(this.resolveUser(ref)); }
  getGroup(ref) { return this._groupView(this.resolveGroup(ref)); }
  listUsers() { return [...this.users.values()].sort((a, b) => a.uid - b.uid).map((u) => this._userView(u)); }
  listGroups() { return [...this.groups.values()].sort((a, b) => a.gid - b.gid).map((g) => this._groupView(g)); }
  addUserToGroup(userRef, groupRef) {
    const user = this.resolveUser(userRef);
    const group = this.resolveGroup(groupRef);
    user.groups.add(group.gid);
    group.members.add(user.uid);
    this._audit("group.add", `${user.name} -> ${group.name}`);
    return this._userView(user);
  }
  removeUserFromGroup(userRef, groupRef) {
    const user = this.resolveUser(userRef);
    const group = this.resolveGroup(groupRef);
    if (user.primaryGid === group.gid) throw kerr("EPERM", "cannot remove user from primary group");
    user.groups.delete(group.gid);
    group.members.delete(user.uid);
    this._audit("group.remove", `${user.name} -/-> ${group.name}`);
    return this._userView(user);
  }
  deleteUser(ref, { force = false } = {}) {
    const user = this.resolveUser(ref);
    if (user.uid === 0 && !force) throw kerr("EPERM", "refusing to delete root");
    for (const gid of user.groups) this.groups.get(gid)?.members.delete(user.uid);
    this.users.delete(user.uid);
    this.usersByName.delete(user.name);
    this._audit("user.delete", user.name);
    return { uid: user.uid, name: user.name };
  }
  deleteGroup(ref) {
    const group = this.resolveGroup(ref);
    if (group.gid === 0) throw kerr("EPERM", "refusing to delete root group");
    for (const u of this.users.values()) {
      if (u.primaryGid === group.gid) throw kerr("EBUSY", `group ${group.name} is primary for ${u.name}`);
    }
    for (const uid of group.members) this.users.get(uid)?.groups.delete(group.gid);
    this.groups.delete(group.gid);
    this.groupsByName.delete(group.name);
    this._audit("group.delete", group.name);
    return { gid: group.gid, name: group.name };
  }
  setPassword(ref, password) {
    const user = this.resolveUser(ref);
    assertNonEmptyString(password, "password", 1024);
    if (password.length < 4) throw kerr("EINVAL", "password too short (min 4)");
    this._saltCounter++;
    user.salt = fnv1a32(`${user.name}:${this._saltCounter}:${user.uid}`).toString(16);
    user.passwordHash = hashPassword(password, user.salt);
    this._audit("user.passwd", user.name);
    return true;
  }
  authenticate(name, password) {
    let user;
    try { user = this.resolveUser(name); } catch { return { ok: false, reason: "no such user" }; }
    if (user.disabled) { user.failedLogins++; return { ok: false, reason: "account disabled" }; }
    if (user.passwordHash === null) return { ok: false, reason: "no password set" };
    const candidate = hashPassword(String(password ?? ""), user.salt);
    if (!timingSafeEqual(candidate, user.passwordHash)) {
      user.failedLogins++;
      this._audit("auth.fail", user.name);
      return { ok: false, reason: "bad password" };
    }
    user.loginCount++;
    this._audit("auth.ok", user.name);
    return { ok: true, user: this._userView(user) };
  }
  setDisabled(ref, disabled) {
    const user = this.resolveUser(ref);
    if (user.uid === 0 && disabled) throw kerr("EPERM", "cannot disable root");
    user.disabled = Boolean(disabled);
    this._audit(disabled ? "user.disable" : "user.enable", user.name);
    return this._userView(user);
  }
  grantCapability(ref, cap) {
    assertOneOf(cap, CAPABILITIES, "capability");
    const user = this.resolveUser(ref);
    user.capabilities.add(cap);
    this._audit("cap.grant", `${user.name} ${cap}`);
    return this._userView(user);
  }
  revokeCapability(ref, cap) {
    assertOneOf(cap, CAPABILITIES, "capability");
    const user = this.resolveUser(ref);
    user.capabilities.delete(cap);
    this._audit("cap.revoke", `${user.name} ${cap}`);
    return this._userView(user);
  }
  hasCapability(ref, cap) {
    const user = this.resolveUser(ref);
    return user.uid === 0 || user.capabilities.has(cap);
  }
  requireCapability(ref, cap) {
    if (!this.hasCapability(ref, cap)) throw kerr("EPERM", `missing ${cap}`);
    return true;
  }
  // Central access decision. Resource: {ownerUid, groupGid, mode, acl?}
  // acl entries: {kind:"user"|"group", id, perms:"rwx"-subset or bitmask}
  // Explicit ACL deny is represented by perms 0 for that principal and wins
  // over mode bits; root and CAP_DAC_OVERRIDE bypass everything except the
  // execute bit rule (root still needs some x bit to execute a file).
  checkAccess(userRef, resource, action) {
    assertOneOf(action, ACTIONS, "action");
    const user = this.resolveUser(userRef);
    if (user.disabled) return { allowed: false, reason: "account disabled", via: "disabled" };
    const mode = parseMode(resource.mode ?? 0o644);
    if (user.uid === 0 || user.capabilities.has("CAP_DAC_OVERRIDE")) {
      if (action === "execute" && !(mode & 0o111)) return { allowed: false, reason: "no execute bit set", via: "root" };
      return { allowed: true, reason: "privileged", via: user.uid === 0 ? "root" : "capability" };
    }
    const acl = resource.acl ?? [];
    for (const entry of acl) {
      const matches = (entry.kind === "user" && entry.id === user.uid) ||
        (entry.kind === "group" && user.groups.has(entry.id));
      if (!matches) continue;
      const bits = typeof entry.perms === "string"
        ? [...entry.perms].reduce((acc, c) => acc | (c === "r" ? 4 : c === "w" ? 2 : c === "x" ? 1 : 0), 0)
        : entry.perms;
      if (bits & ACTION_BIT[action]) return { allowed: true, reason: "acl grant", via: "acl" };
      if (bits === 0) return { allowed: false, reason: "acl deny", via: "acl" };
    }
    const klass = user.uid === resource.ownerUid ? "owner"
      : user.groups.has(resource.groupGid) ? "group" : "other";
    const allowed = modeAllows(mode, klass, action);
    return { allowed, reason: allowed ? `${klass} mode bits` : `${klass} lacks ${action}`, via: klass };
  }
  requireAccess(userRef, resource, action, path = "") {
    const decision = this.checkAccess(userRef, resource, action);
    if (!decision.allowed) throw kerr("EACCES", `${action} ${path} (${decision.reason})`);
    return decision;
  }
  canChmod(userRef, resource) {
    const user = this.resolveUser(userRef);
    return user.uid === 0 || user.uid === resource.ownerUid || user.capabilities.has("CAP_SYS_ADMIN");
  }
  canChown(userRef, resource, newOwnerUid) {
    const user = this.resolveUser(userRef);
    if (user.uid === 0 || user.capabilities.has("CAP_CHOWN")) return true;
    // Unprivileged owner may only give the file to a group they belong to,
    // keeping ownership (chgrp semantics), never change the owner itself.
    return user.uid === resource.ownerUid && (newOwnerUid === undefined || newOwnerUid === user.uid);
  }
  canSignal(senderRef, targetOwnerUid) {
    const sender = this.resolveUser(senderRef);
    return sender.uid === 0 || sender.uid === targetOwnerUid || sender.capabilities.has("CAP_KILL");
  }
  umaskApply(requestedMode, umask) {
    return parseMode(requestedMode) & ~parseMode(umask) & 0o777;
  }
  serialize() {
    return {
      nextUid: this.nextUid, nextGid: this.nextGid, saltCounter: this._saltCounter,
      users: [...this.users.values()].map((u) => ({
        uid: u.uid, name: u.name, primaryGid: u.primaryGid, groups: [...u.groups],
        home: u.home, shell: u.shell, disabled: u.disabled,
        capabilities: [...u.capabilities], passwordHash: u.passwordHash, salt: u.salt,
        loginCount: u.loginCount, failedLogins: u.failedLogins,
      })),
      groups: [...this.groups.values()].map((g) => ({ gid: g.gid, name: g.name, members: [...g.members] })),
      auditLog: this.auditLog.slice(-512),
    };
  }
  static deserialize(data) {
    if (!data || !Array.isArray(data.users) || !Array.isArray(data.groups)) throw kerr("EINVAL", "corrupt permissions snapshot");
    const pm = Object.create(PermissionManager.prototype);
    pm.users = new Map(); pm.usersByName = new Map();
    pm.groups = new Map(); pm.groupsByName = new Map();
    pm.nextUid = data.nextUid; pm.nextGid = data.nextGid;
    pm.auditLog = data.auditLog ?? []; pm._saltCounter = data.saltCounter ?? 0;
    for (const g of data.groups) {
      pm.groups.set(g.gid, { gid: g.gid, name: g.name, members: new Set(g.members) });
      pm.groupsByName.set(g.name, g.gid);
    }
    for (const u of data.users) {
      pm.users.set(u.uid, { ...u, groups: new Set(u.groups), capabilities: new Set(u.capabilities), createdSeq: 0 });
      pm.usersByName.set(u.name, u.uid);
    }
    if (!pm.users.has(0)) throw kerr("EINVAL", "permissions snapshot has no root user");
    return pm;
  }
}
