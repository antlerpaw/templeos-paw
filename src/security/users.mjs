import { hashPassword, verifyPassword, randomBytes, bytesToHex } from "../stdlib/crypto.mjs";
import { serr, assertNonEmptyString, assertInteger, normalizeClock, uniqueStrings } from "./errors.mjs";
import { PasswordPolicy } from "./password-policy.mjs";
export const USERNAME_RE = /^[a-z_][a-z0-9_-]{1,31}$/;
export const GROUPNAME_RE = /^[a-z_][a-z0-9_-]{1,31}$/;
export const RESERVED_USERNAMES = Object.freeze([
  "root", "admin", "system", "daemon", "nobody", "kernel", "temple", "paw",
]);
export const DEFAULT_LOCKOUT = Object.freeze({
  maxFailures: 5,
  baseLockMs: 60_000,
  maxLockMs: 3_600_000,
  failureWindowMs: 15 * 60_000,
  escalateAfter: 2,
});
function validateName(name, kind, pattern) {
  assertNonEmptyString(name, `${kind} name`, 32);
  if (!pattern.test(name)) {
    throw serr("EINVAL", `${kind} name ${name} must match ${pattern}`, { name });
  }
  return name;
}
export class UserStore {
  constructor(options = {}) {
    this.now = normalizeClock(options.now);
    this.audit = options.audit ?? null;
    this.permissions = options.permissions ?? null;
    this.policy = options.policy instanceof PasswordPolicy
      ? options.policy
      : new PasswordPolicy(options.policy ?? {});
    this.lockout = { ...DEFAULT_LOCKOUT, ...(options.lockout ?? {}) };
    this.iterations = options.iterations ?? 30_000;
    assertInteger(this.iterations, "pbkdf2 iterations", { min: 1, max: 2_000_000 });
    this.random = options.randomBytes ?? randomBytes;
    this.users = new Map();
    this.usersByName = new Map();
    this.groups = new Map();
    this.groupsByName = new Map();
    this.nextUid = options.firstUid ?? 1000;
    this.nextGid = options.firstGid ?? 1000;
    this.createGroup("users", { system: true, description: "default user group" });
    this.createGroup("admins", { system: true, description: "temple administrators" });
    this.createGroup("guests", { system: true, description: "restricted guest accounts" });
  }
  _audit(event, options = {}) {
    if (this.audit) this.audit.record(options.category ?? "user", event, options);
  }
  _mirrorGroup(group) {
    if (!this.permissions) return;
    try {
      this.permissions.createGroup(group.name, { gid: group.gid });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  _mirrorUser(user) {
    if (!this.permissions) return;
    try {
      this.permissions.createUser(user.name, {
        uid: user.uid,
        primaryGid: user.primaryGid,
        home: user.home,
        shell: user.shell,
      });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    for (const gid of user.groups) {
      const group = this.groups.get(gid);
      if (!group) continue;
      try {
        this.permissions.addUserToGroup(user.name, group.name);
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "EEXIST") throw error;
      }
    }
  }
  createGroup(name, options = {}) {
    validateName(name, "group", GROUPNAME_RE);
    if (this.groupsByName.has(name)) throw serr("EEXIST", `group ${name} already exists`);
    const gid = options.gid === undefined ? this.nextGid : assertInteger(options.gid, "gid", { min: 0 });
    if (this.groups.has(gid)) throw serr("EEXIST", `gid ${gid} already exists`);
    if (gid >= this.nextGid) this.nextGid = gid + 1;
    const group = {
      gid,
      name,
      description: options.description ?? "",
      system: Boolean(options.system),
      members: new Set(),
      createdAt: this.now(),
      createdBy: options.createdBy ?? null,
    };
    this.groups.set(gid, group);
    this.groupsByName.set(name, gid);
    this._mirrorGroup(group);
    this._audit("group.create", { actor: options.createdBy ?? null, target: name, outcome: "success", detail: { gid } });
    return this.groupView(group);
  }
  resolveGroup(ref) {
    const gid = typeof ref === "number" ? ref : this.groupsByName.get(String(ref));
    const group = gid === undefined ? undefined : this.groups.get(gid);
    if (!group) throw serr("ENOENT", `no such group ${ref}`);
    return group;
  }
  hasGroup(ref) {
    try {
      this.resolveGroup(ref);
      return true;
    } catch {
      return false;
    }
  }
  groupView(group) {
    return {
      gid: group.gid,
      name: group.name,
      description: group.description,
      system: group.system,
      members: [...group.members].sort((a, b) => a - b),
      memberNames: [...group.members].map((uid) => this.users.get(uid)?.name).filter(Boolean).sort(),
      createdAt: group.createdAt,
    };
  }
  getGroup(ref) {
    return this.groupView(this.resolveGroup(ref));
  }
  listGroups() {
    return [...this.groups.values()].sort((a, b) => a.gid - b.gid).map((g) => this.groupView(g));
  }
  updateGroup(ref, patch = {}, actor = null) {
    const group = this.resolveGroup(ref);
    if (patch.description !== undefined) group.description = String(patch.description).slice(0, 256);
    this._audit("group.update", { actor, target: group.name, outcome: "success" });
    return this.groupView(group);
  }
  deleteGroup(ref, options = {}) {
    const group = this.resolveGroup(ref);
    if (group.system && !options.force) throw serr("EPERM", `refusing to delete system group ${group.name}`);
    for (const user of this.users.values()) {
      if (user.primaryGid === group.gid) {
        throw serr("EBUSY", `group ${group.name} is the primary group of ${user.name}`);
      }
    }
    for (const uid of group.members) this.users.get(uid)?.groups.delete(group.gid);
    this.groups.delete(group.gid);
    this.groupsByName.delete(group.name);
    if (this.permissions) {
      try {
        this.permissions.deleteGroup(group.name);
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "EBUSY" && error.code !== "EPERM") throw error;
      }
    }
    this._audit("group.delete", { actor: options.actor ?? null, target: group.name, outcome: "success" });
    return { gid: group.gid, name: group.name };
  }
  register(username, password, options = {}) {
    validateName(username, "user", USERNAME_RE);
    if (RESERVED_USERNAMES.includes(username) && !options.allowReserved) {
      throw serr("EPERM", `username ${username} is reserved`);
    }
    if (this.usersByName.has(username)) throw serr("EEXIST", `user ${username} already exists`);
    this.policy.assertAcceptable(password, { username, displayName: options.displayName });
    const uid = options.uid === undefined ? this.nextUid : assertInteger(options.uid, "uid", { min: 0 });
    if (this.users.has(uid)) throw serr("EEXIST", `uid ${uid} already exists`);
    if (uid >= this.nextUid) this.nextUid = uid + 1;
    let primaryGroup;
    if (options.primaryGroup !== undefined) {
      primaryGroup = this.resolveGroup(options.primaryGroup);
    } else if (this.groupsByName.has(username)) {
      primaryGroup = this.resolveGroup(username);
    } else {
      this.createGroup(username, { description: `private group of ${username}` });
      primaryGroup = this.resolveGroup(username);
    }
    const extraGroups = uniqueStrings(options.groups ?? ["users"]);
    const user = {
      uid,
      name: username,
      displayName: options.displayName ?? username,
      primaryGid: primaryGroup.gid,
      groups: new Set([primaryGroup.gid]),
      home: options.home ?? `/home/${username}`,
      shell: options.shell ?? "/bin/pawsh",
      email: options.email ?? null,
      disabled: false,
      disabledReason: null,
      passwordHash: null,
      passwordHistory: [],
      passwordChangedAt: null,
      mustChangePassword: Boolean(options.mustChangePassword),
      createdAt: this.now(),
      updatedAt: this.now(),
      lastLoginAt: null,
      loginCount: 0,
      failedLogins: 0,
      failureTimes: [],
      lockCount: 0,
      lockedUntil: 0,
      totpEnabled: false,
      roles: uniqueStrings(options.roles ?? []),
    };
    this.users.set(uid, user);
    this.usersByName.set(username, uid);
    primaryGroup.members.add(uid);
    for (const groupName of extraGroups) {
      if (groupName === username) continue;
      this.addUserToGroup(username, groupName, { silent: true });
    }
    this._setPasswordHash(user, password);
    this._mirrorUser(user);
    this._audit("user.register", {
      actor: options.actor ?? username,
      target: username,
      outcome: "success",
      detail: { uid, groups: [...user.groups] },
    });
    return this.userView(user);
  }
  createUser(username, password, options = {}) {
    return this.register(username, password, options);
  }
  _setPasswordHash(user, password) {
    const salt = this.random(16);
    const encoded = hashPassword(password, { iterations: this.iterations, salt });
    if (user.passwordHash) {
      user.passwordHistory.unshift(user.passwordHash);
      const keep = Math.max(0, this.policy.config.historySize);
      user.passwordHistory = user.passwordHistory.slice(0, keep);
    }
    user.passwordHash = encoded;
    user.passwordChangedAt = this.now();
    user.updatedAt = this.now();
  }
  resolveUser(ref) {
    const uid = typeof ref === "number" ? ref : this.usersByName.get(String(ref));
    const user = uid === undefined ? undefined : this.users.get(uid);
    if (!user) throw serr("ENOENT", `no such user ${ref}`);
    return user;
  }
  hasUser(ref) {
    try {
      this.resolveUser(ref);
      return true;
    } catch {
      return false;
    }
  }
  userView(user) {
    const now = this.now();
    return {
      uid: user.uid,
      name: user.name,
      displayName: user.displayName,
      primaryGid: user.primaryGid,
      groups: [...user.groups].sort((a, b) => a - b),
      groupNames: [...user.groups].map((gid) => this.groups.get(gid)?.name).filter(Boolean).sort(),
      home: user.home,
      shell: user.shell,
      email: user.email,
      disabled: user.disabled,
      locked: user.lockedUntil > now,
      lockedUntil: user.lockedUntil > now ? user.lockedUntil : null,
      mustChangePassword: user.mustChangePassword,
      passwordExpired: this.policy.isExpired(user.passwordChangedAt, now),
      passwordChangedAt: user.passwordChangedAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      lastLoginAt: user.lastLoginAt,
      loginCount: user.loginCount,
      failedLogins: user.failedLogins,
      lockCount: user.lockCount,
      totpEnabled: user.totpEnabled,
      roles: [...user.roles],
      isAdmin: this.isAdmin(user.name),
    };
  }
  getUser(ref) {
    return this.userView(this.resolveUser(ref));
  }
  listUsers(filter = {}) {
    let users = [...this.users.values()].sort((a, b) => a.uid - b.uid);
    if (filter.group !== undefined) {
      const group = this.resolveGroup(filter.group);
      users = users.filter((user) => user.groups.has(group.gid));
    }
    if (filter.disabled !== undefined) users = users.filter((user) => user.disabled === filter.disabled);
    if (filter.search !== undefined) {
      const needle = String(filter.search).toLowerCase();
      users = users.filter((user) => user.name.includes(needle) || user.displayName.toLowerCase().includes(needle));
    }
    return users.map((user) => this.userView(user));
  }
  updateUser(ref, patch = {}, actor = null) {
    const user = this.resolveUser(ref);
    if (patch.displayName !== undefined) user.displayName = String(patch.displayName).slice(0, 128);
    if (patch.email !== undefined) {
      if (patch.email !== null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(patch.email)) {
        throw serr("EINVAL", "email address looks invalid");
      }
      user.email = patch.email;
    }
    if (patch.shell !== undefined) user.shell = String(patch.shell).slice(0, 128);
    if (patch.home !== undefined) {
      if (!String(patch.home).startsWith("/")) throw serr("EINVAL", "home must be an absolute path");
      user.home = String(patch.home);
    }
    if (patch.roles !== undefined) user.roles = uniqueStrings(patch.roles);
    user.updatedAt = this.now();
    this._audit("user.update", { actor, target: user.name, outcome: "success", detail: { fields: Object.keys(patch) } });
    return this.userView(user);
  }
  deleteUser(ref, options = {}) {
    const user = this.resolveUser(ref);
    for (const gid of user.groups) this.groups.get(gid)?.members.delete(user.uid);
    this.users.delete(user.uid);
    this.usersByName.delete(user.name);
    if (this.permissions) {
      try {
        this.permissions.deleteUser(user.name, { force: true });
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "EPERM") throw error;
      }
    }
    this._audit("user.delete", { actor: options.actor ?? null, target: user.name, outcome: "success", detail: { uid: user.uid } });
    return { uid: user.uid, name: user.name };
  }
  addUserToGroup(userRef, groupRef, options = {}) {
    const user = this.resolveUser(userRef);
    const group = this.resolveGroup(groupRef);
    const already = user.groups.has(group.gid);
    user.groups.add(group.gid);
    group.members.add(user.uid);
    user.updatedAt = this.now();
    if (this.permissions) {
      try {
        this.permissions.addUserToGroup(user.name, group.name);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    if (!options.silent) {
      this._audit("group.add", {
        category: "group",
        actor: options.actor ?? null,
        target: group.name,
        outcome: "success",
        detail: { user: user.name, alreadyMember: already },
      });
    }
    return this.userView(user);
  }
  removeUserFromGroup(userRef, groupRef, options = {}) {
    const user = this.resolveUser(userRef);
    const group = this.resolveGroup(groupRef);
    if (user.primaryGid === group.gid) throw serr("EPERM", "cannot remove a user from their primary group");
    user.groups.delete(group.gid);
    group.members.delete(user.uid);
    user.updatedAt = this.now();
    if (this.permissions) {
      try {
        this.permissions.removeUserFromGroup(user.name, group.name);
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "EPERM") throw error;
      }
    }
    this._audit("group.remove", {
      category: "group",
      actor: options.actor ?? null,
      target: group.name,
      outcome: "success",
      detail: { user: user.name },
    });
    return this.userView(user);
  }
  setPrimaryGroup(userRef, groupRef, actor = null) {
    const user = this.resolveUser(userRef);
    const group = this.resolveGroup(groupRef);
    if (!user.groups.has(group.gid)) this.addUserToGroup(user.name, group.name, { silent: true });
    user.primaryGid = group.gid;
    user.updatedAt = this.now();
    this._audit("user.primaryGroup", { actor, target: user.name, outcome: "success", detail: { group: group.name } });
    return this.userView(user);
  }
  isInGroup(userRef, groupRef) {
    const user = this.resolveUser(userRef);
    const group = this.resolveGroup(groupRef);
    return user.groups.has(group.gid);
  }
  isAdmin(userRef) {
    const user = typeof userRef === "object" && userRef !== null && userRef.groups instanceof Set
      ? userRef
      : this.resolveUser(userRef);
    if (user.roles.includes("admin")) return true;
    const admins = this.groupsByName.get("admins");
    return admins !== undefined && user.groups.has(admins);
  }
  requireAdmin(userRef) {
    if (!this.isAdmin(userRef)) throw serr("EPERM", "administrator rights required");
    return true;
  }
  setDisabled(ref, disabled, options = {}) {
    const user = this.resolveUser(ref);
    user.disabled = Boolean(disabled);
    user.disabledReason = disabled ? (options.reason ?? null) : null;
    user.updatedAt = this.now();
    if (this.permissions) {
      try {
        this.permissions.setDisabled(user.name, user.disabled);
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "EPERM") throw error;
      }
    }
    this._audit(disabled ? "user.disable" : "user.enable", {
      actor: options.actor ?? null,
      target: user.name,
      outcome: "success",
      severity: disabled ? "notice" : "info",
    });
    return this.userView(user);
  }
  changePassword(ref, currentPassword, newPassword, options = {}) {
    const user = this.resolveUser(ref);
    if (!options.skipCurrentCheck) {
      if (!user.passwordHash || !verifyPassword(String(currentPassword ?? ""), user.passwordHash)) {
        this._recordFailure(user, "password-change");
        throw serr("EAUTH", "current password does not match");
      }
    }
    this.policy.assertAcceptable(newPassword, { username: user.name, displayName: user.displayName });
    if (user.passwordHash && verifyPassword(newPassword, user.passwordHash)) {
      throw serr("EPOLICY", "new password must differ from the current password");
    }
    for (const oldHash of user.passwordHistory) {
      if (verifyPassword(newPassword, oldHash)) {
        throw serr("EPOLICY", `password was used recently (history of ${this.policy.config.historySize})`);
      }
    }
    this._setPasswordHash(user, newPassword);
    user.mustChangePassword = false;
    user.failureTimes = [];
    user.lockedUntil = 0;
    this._audit("user.passwordChange", { actor: options.actor ?? user.name, target: user.name, outcome: "success" });
    return this.userView(user);
  }
  resetPassword(ref, newPassword, options = {}) {
    const user = this.resolveUser(ref);
    this.policy.assertAcceptable(newPassword, { username: user.name, displayName: user.displayName });
    this._setPasswordHash(user, newPassword);
    user.mustChangePassword = options.mustChangePassword ?? true;
    user.failureTimes = [];
    user.lockedUntil = 0;
    this._audit("user.passwordReset", {
      actor: options.actor ?? null,
      target: user.name,
      outcome: "success",
      severity: "notice",
    });
    return this.userView(user);
  }
  _pruneFailures(user) {
    const cutoff = this.now() - this.lockout.failureWindowMs;
    user.failureTimes = user.failureTimes.filter((at) => at >= cutoff);
  }
  _recordFailure(user, source) {
    const now = this.now();
    user.failedLogins++;
    user.failureTimes.push(now);
    this._pruneFailures(user);
    let locked = false;
    if (user.failureTimes.length >= this.lockout.maxFailures && user.lockedUntil <= now) {
      user.lockCount++;
      const exponent = Math.max(0, Math.floor((user.lockCount - 1) / Math.max(1, this.lockout.escalateAfter)));
      const duration = Math.min(this.lockout.maxLockMs, this.lockout.baseLockMs * 2 ** exponent);
      user.lockedUntil = now + duration;
      user.failureTimes = [];
      locked = true;
      this._audit("auth.lockout", {
        category: "auth",
        actor: user.name,
        target: user.name,
        outcome: "failure",
        severity: "warning",
        detail: { source, lockMs: duration, lockCount: user.lockCount },
      });
    }
    return { locked, lockedUntil: user.lockedUntil, failuresInWindow: user.failureTimes.length };
  }
  lockStatus(ref) {
    const user = this.resolveUser(ref);
    const now = this.now();
    this._pruneFailures(user);
    return {
      locked: user.lockedUntil > now,
      lockedUntil: user.lockedUntil > now ? user.lockedUntil : null,
      retryAfterMs: Math.max(0, user.lockedUntil - now),
      failuresInWindow: user.failureTimes.length,
      maxFailures: this.lockout.maxFailures,
      lockCount: user.lockCount,
    };
  }
  unlock(ref, actor = null) {
    const user = this.resolveUser(ref);
    user.lockedUntil = 0;
    user.failureTimes = [];
    this._audit("auth.unlock", { category: "auth", actor, target: user.name, outcome: "success", severity: "notice" });
    return this.userView(user);
  }
  authenticate(username, password, options = {}) {
    const now = this.now();
    let user = null;
    try {
      user = this.resolveUser(username);
    } catch {
      user = null;
    }
    if (!user) {
      const dummySalt = this.random(16);
      hashPassword(String(password ?? ""), { iterations: this.iterations, salt: dummySalt });
      this._audit("auth.login", {
        category: "auth",
        actor: String(username),
        outcome: "failure",
        severity: "notice",
        detail: { reason: "no-such-user", source: options.source ?? null },
      });
      return { ok: false, reason: "invalid-credentials" };
    }
    if (user.disabled) {
      this._audit("auth.login", {
        category: "auth",
        actor: user.name,
        outcome: "failure",
        severity: "warning",
        detail: { reason: "disabled", source: options.source ?? null },
      });
      return { ok: false, reason: "account-disabled" };
    }
    if (user.lockedUntil > now) {
      this._audit("auth.login", {
        category: "auth",
        actor: user.name,
        outcome: "failure",
        severity: "warning",
        detail: { reason: "locked", retryAfterMs: user.lockedUntil - now },
      });
      return { ok: false, reason: "account-locked", retryAfterMs: user.lockedUntil - now, lockedUntil: user.lockedUntil };
    }
    const matches = user.passwordHash !== null && verifyPassword(String(password ?? ""), user.passwordHash);
    if (!matches) {
      const failure = this._recordFailure(user, options.source ?? "login");
      this._audit("auth.login", {
        category: "auth",
        actor: user.name,
        outcome: "failure",
        severity: failure.locked ? "alert" : "notice",
        detail: { reason: "bad-password", source: options.source ?? null, locked: failure.locked },
      });
      return {
        ok: false,
        reason: failure.locked ? "account-locked" : "invalid-credentials",
        retryAfterMs: failure.locked ? user.lockedUntil - now : 0,
        failuresInWindow: failure.failuresInWindow,
      };
    }
    user.failureTimes = [];
    user.loginCount++;
    user.lastLoginAt = now;
    user.updatedAt = now;
    const expired = this.policy.isExpired(user.passwordChangedAt, now);
    this._audit("auth.login", {
      category: "auth",
      actor: user.name,
      outcome: "success",
      detail: { source: options.source ?? null, passwordExpired: expired },
    });
    return {
      ok: true,
      user: this.userView(user),
      mustChangePassword: user.mustChangePassword || expired,
      passwordExpired: expired,
    };
  }
  setTotpEnabled(ref, enabled) {
    const user = this.resolveUser(ref);
    user.totpEnabled = Boolean(enabled);
    user.updatedAt = this.now();
    return this.userView(user);
  }
  generateRecoveryHint(ref) {
    const user = this.resolveUser(ref);
    return `${user.name}-${bytesToHex(this.random(4))}`;
  }
  serialize() {
    return {
      format: "templeos-paw-users/1",
      nextUid: this.nextUid,
      nextGid: this.nextGid,
      iterations: this.iterations,
      groups: [...this.groups.values()].map((group) => ({
        gid: group.gid,
        name: group.name,
        description: group.description,
        system: group.system,
        members: [...group.members],
        createdAt: group.createdAt,
      })),
      users: [...this.users.values()].map((user) => ({
        uid: user.uid,
        name: user.name,
        displayName: user.displayName,
        primaryGid: user.primaryGid,
        groups: [...user.groups],
        home: user.home,
        shell: user.shell,
        email: user.email,
        disabled: user.disabled,
        disabledReason: user.disabledReason,
        passwordHash: user.passwordHash,
        passwordHistory: [...user.passwordHistory],
        passwordChangedAt: user.passwordChangedAt,
        mustChangePassword: user.mustChangePassword,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        lastLoginAt: user.lastLoginAt,
        loginCount: user.loginCount,
        failedLogins: user.failedLogins,
        lockCount: user.lockCount,
        lockedUntil: user.lockedUntil,
        totpEnabled: user.totpEnabled,
        roles: [...user.roles],
      })),
    };
  }
  static deserialize(data, options = {}) {
    if (!data || data.format !== "templeos-paw-users/1") throw serr("EINVAL", "corrupt user store snapshot");
    const store = Object.create(UserStore.prototype);
    store.now = normalizeClock(options.now);
    store.audit = options.audit ?? null;
    store.permissions = options.permissions ?? null;
    store.policy = options.policy instanceof PasswordPolicy ? options.policy : new PasswordPolicy(options.policy ?? {});
    store.lockout = { ...DEFAULT_LOCKOUT, ...(options.lockout ?? {}) };
    store.iterations = options.iterations ?? data.iterations ?? 30_000;
    store.random = options.randomBytes ?? randomBytes;
    store.users = new Map();
    store.usersByName = new Map();
    store.groups = new Map();
    store.groupsByName = new Map();
    store.nextUid = data.nextUid;
    store.nextGid = data.nextGid;
    for (const groupData of data.groups) {
      const group = { ...groupData, members: new Set(groupData.members), createdBy: null };
      store.groups.set(group.gid, group);
      store.groupsByName.set(group.name, group.gid);
      store._mirrorGroup(group);
    }
    for (const userData of data.users) {
      const user = { ...userData, groups: new Set(userData.groups), failureTimes: [] };
      store.users.set(user.uid, user);
      store.usersByName.set(user.name, user.uid);
      store._mirrorUser(user);
    }
    return store;
  }
  stats() {
    const now = this.now();
    let disabled = 0;
    let locked = 0;
    let admins = 0;
    let totp = 0;
    for (const user of this.users.values()) {
      if (user.disabled) disabled++;
      if (user.lockedUntil > now) locked++;
      if (this.isAdmin(user.name)) admins++;
      if (user.totpEnabled) totp++;
    }
    return { users: this.users.size, groups: this.groups.size, disabled, locked, admins, totpEnabled: totp };
  }
}
