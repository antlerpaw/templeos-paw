import { normalizePath, dirname, basename, joinPath } from "../kernel/vfs.mjs";
import { PERM, ACTIONS, parseMode, formatMode } from "../kernel/permissions.mjs";
import { serr, assertOneOf, normalizeClock } from "./errors.mjs";
export { PERM, ACTIONS, parseMode, formatMode };
const ACTION_BIT = { read: PERM.READ, write: PERM.WRITE, execute: PERM.EXECUTE };
export function permsToBits(perms) {
  if (typeof perms === "number") {
    if (!Number.isInteger(perms) || perms < 0 || perms > 7) throw serr("EINVAL", `bad permission bits ${perms}`);
    return perms;
  }
  if (typeof perms !== "string" || !/^[rwx-]{0,3}$/.test(perms)) {
    throw serr("EINVAL", `bad permission string ${JSON.stringify(perms)} (use e.g. "rw-")`);
  }
  let bits = 0;
  if (perms.includes("r")) bits |= PERM.READ;
  if (perms.includes("w")) bits |= PERM.WRITE;
  if (perms.includes("x")) bits |= PERM.EXECUTE;
  return bits;
}
export function bitsToPerms(bits) {
  const value = permsToBits(bits);
  return `${value & PERM.READ ? "r" : "-"}${value & PERM.WRITE ? "w" : "-"}${value & PERM.EXECUTE ? "x" : "-"}`;
}
export function parsePrincipal(spec) {
  if (spec && typeof spec === "object" && spec.kind && spec.id !== undefined) {
    assertOneOf(spec.kind, ["user", "group"], "principal kind");
    return { kind: spec.kind, id: spec.id, name: spec.name ?? null };
  }
  const text = String(spec);
  const match = text.match(/^(user|group|u|g):(.+)$/);
  if (!match) throw serr("EINVAL", `principal ${text} must look like user:name or group:name`);
  const kind = match[1].startsWith("u") ? "user" : "group";
  const ref = /^\d+$/.test(match[2]) ? Number(match[2]) : match[2];
  return { kind, id: ref, name: typeof ref === "string" ? ref : null };
}
export function ancestorPaths(path) {
  const normalized = normalizePath(path);
  if (normalized === "/") return [];
  const parts = normalized.slice(1).split("/");
  const out = ["/"];
  let current = "";
  for (let i = 0; i < parts.length - 1; i++) {
    current = `${current}/${parts[i]}`;
    out.push(current);
  }
  return out;
}
export class AclService {
  constructor(options = {}) {
    if (!options.vfs) throw serr("EINVAL", "AclService needs a kernel VFS");
    if (!options.permissions) throw serr("EINVAL", "AclService needs a kernel PermissionManager");
    this.vfs = options.vfs;
    this.permissions = options.permissions;
    this.users = options.users ?? null;
    this.audit = options.audit ?? null;
    this.now = normalizeClock(options.now);
    this.defaults = new Map();
    this.masks = new Map();
    if (!this.vfs.permissions) this.vfs.permissions = this.permissions;
  }
  _audit(event, options = {}) {
    if (this.audit) this.audit.record("acl", event, options);
  }
  resolvePrincipal(spec) {
    const principal = parsePrincipal(spec);
    if (principal.kind === "user") {
      if (this.users && this.users.hasUser(principal.id)) {
        const user = this.users.getUser(principal.id);
        return { kind: "user", id: user.uid, name: user.name };
      }
      const user = this.permissions.getUser(principal.id);
      return { kind: "user", id: user.uid, name: user.name };
    }
    if (this.users && this.users.hasGroup(principal.id)) {
      const group = this.users.getGroup(principal.id);
      return { kind: "group", id: group.gid, name: group.name };
    }
    const group = this.permissions.getGroup(principal.id);
    return { kind: "group", id: group.gid, name: group.name };
  }
  resolveActor(username) {
    if (this.users && this.users.hasUser(username)) return this.users.getUser(username);
    return this.permissions.getUser(username);
  }
  _stat(path) {
    return this.vfs.lstat(normalizePath(path));
  }
  _requireAdminOrOwner(actor, path) {
    const stat = this._stat(path);
    const view = this.resolveActor(actor);
    const isAdmin = this.users ? this.users.isAdmin(actor) : view.uid === 0;
    if (view.uid !== 0 && view.uid !== stat.ownerUid && !isAdmin) {
      throw serr("EPERM", `${actor} may not change ACLs on ${path} (not owner or admin)`);
    }
    return stat;
  }
  getAcl(path) {
    const normalized = normalizePath(path);
    const stat = this._stat(normalized);
    return {
      path: normalized,
      type: stat.type,
      ownerUid: stat.ownerUid,
      groupGid: stat.groupGid,
      mode: stat.mode,
      modeString: formatMode(stat.mode),
      entries: (stat.acl ?? []).map((entry) => ({
        kind: entry.kind,
        id: entry.id,
        perms: bitsToPerms(permsToBits(entry.perms)),
        bits: permsToBits(entry.perms),
      })),
      defaultEntries: this.getDefaultAcl(normalized),
      mask: this.masks.has(normalized) ? bitsToPerms(this.masks.get(normalized)) : null,
      inherited: this.inheritedEntries(normalized),
    };
  }
  getDefaultAcl(path) {
    const entries = this.defaults.get(normalizePath(path)) ?? [];
    return entries.map((entry) => ({ ...entry, perms: bitsToPerms(entry.bits) }));
  }
  setDefaultAcl(path, entries, options = {}) {
    const normalized = normalizePath(path);
    const stat = this._requireAdminOrOwner(options.actor ?? "root", normalized);
    if (stat.type !== "dir") throw serr("ENOTDIR", `default ACLs only apply to directories: ${normalized}`);
    const normalizedEntries = entries.map((entry) => {
      const principal = this.resolvePrincipal(entry.principal ?? entry);
      return { kind: principal.kind, id: principal.id, name: principal.name, bits: permsToBits(entry.perms) };
    });
    this.defaults.set(normalized, normalizedEntries);
    this._audit("acl.defaultSet", {
      actor: options.actor ?? null,
      target: normalized,
      outcome: "success",
      detail: { entries: normalizedEntries.length },
    });
    return this.getDefaultAcl(normalized);
  }
  inheritedEntries(path) {
    const normalized = normalizePath(path);
    const collected = new Map();
    for (const ancestor of ancestorPaths(normalized)) {
      for (const entry of this.defaults.get(ancestor) ?? []) {
        collected.set(`${entry.kind}:${entry.id}`, { ...entry, from: ancestor });
      }
    }
    return [...collected.values()].map((entry) => ({ ...entry, perms: bitsToPerms(entry.bits) }));
  }
  effectiveEntries(path) {
    const normalized = normalizePath(path);
    const stat = this._stat(normalized);
    const merged = new Map();
    for (const entry of this.inheritedEntries(normalized)) {
      merged.set(`${entry.kind}:${entry.id}`, { kind: entry.kind, id: entry.id, perms: entry.bits, source: `inherited:${entry.from}` });
    }
    for (const entry of stat.acl ?? []) {
      merged.set(`${entry.kind}:${entry.id}`, {
        kind: entry.kind,
        id: entry.id,
        perms: permsToBits(entry.perms),
        source: "explicit",
      });
    }
    return [...merged.values()];
  }
  grant(path, principalSpec, perms, options = {}) {
    const normalized = normalizePath(path);
    this._requireAdminOrOwner(options.actor ?? "root", normalized);
    const principal = this.resolvePrincipal(principalSpec);
    const bits = permsToBits(perms);
    const stat = this._stat(normalized);
    const entries = (stat.acl ?? []).filter((entry) => !(entry.kind === principal.kind && entry.id === principal.id));
    entries.push({ kind: principal.kind, id: principal.id, perms: bits });
    this.vfs.setAcl(normalized, entries);
    this._audit("acl.grant", {
      actor: options.actor ?? null,
      target: normalized,
      outcome: "success",
      detail: { principal: `${principal.kind}:${principal.name}`, perms: bitsToPerms(bits) },
    });
    return this.getAcl(normalized);
  }
  deny(path, principalSpec, options = {}) {
    return this.grant(path, principalSpec, 0, options);
  }
  revoke(path, principalSpec, options = {}) {
    const normalized = normalizePath(path);
    this._requireAdminOrOwner(options.actor ?? "root", normalized);
    const principal = this.resolvePrincipal(principalSpec);
    const stat = this._stat(normalized);
    const before = (stat.acl ?? []).length;
    const entries = (stat.acl ?? []).filter((entry) => !(entry.kind === principal.kind && entry.id === principal.id));
    this.vfs.setAcl(normalized, entries);
    this._audit("acl.revoke", {
      actor: options.actor ?? null,
      target: normalized,
      outcome: "success",
      detail: { principal: `${principal.kind}:${principal.name}`, removed: before - entries.length },
    });
    return this.getAcl(normalized);
  }
  clearAcl(path, options = {}) {
    const normalized = normalizePath(path);
    this._requireAdminOrOwner(options.actor ?? "root", normalized);
    this.vfs.setAcl(normalized, []);
    this.defaults.delete(normalized);
    this.masks.delete(normalized);
    this._audit("acl.clear", { actor: options.actor ?? null, target: normalized, outcome: "success" });
    return this.getAcl(normalized);
  }
  setMask(path, perms, options = {}) {
    const normalized = normalizePath(path);
    this._requireAdminOrOwner(options.actor ?? "root", normalized);
    if (perms === null) this.masks.delete(normalized);
    else this.masks.set(normalized, permsToBits(perms));
    this._audit("acl.mask", {
      actor: options.actor ?? null,
      target: normalized,
      outcome: "success",
      detail: { mask: perms === null ? null : bitsToPerms(permsToBits(perms)) },
    });
    return this.getAcl(normalized);
  }
  check(username, path, action, options = {}) {
    assertOneOf(action, ACTIONS, "action");
    const normalized = normalizePath(path);
    if (options.checkAncestors !== false) {
      for (const ancestor of ancestorPaths(normalized)) {
        const decision = this._checkNode(username, ancestor, "execute");
        if (!decision.allowed) {
          const result = {
            allowed: false,
            reason: `no execute (traverse) permission on ancestor ${ancestor}: ${decision.reason}`,
            via: "ancestor",
            path: normalized,
            action,
            blockedBy: ancestor,
          };
          if (options.audit) this._auditDecision(username, result);
          return result;
        }
      }
    }
    const result = { ...this._checkNode(username, normalized, action), path: normalized, action };
    if (options.audit) this._auditDecision(username, result);
    return result;
  }
  _auditDecision(username, result) {
    this._audit(result.allowed ? "acl.allow" : "acl.deny", {
      actor: username,
      target: result.path,
      outcome: result.allowed ? "success" : "failure",
      severity: result.allowed ? "debug" : "notice",
      detail: { action: result.action, via: result.via, reason: result.reason },
    });
  }
  _checkNode(username, path, action) {
    const stat = this._stat(path);
    const entries = this.effectiveEntries(path);
    const resource = {
      ownerUid: stat.ownerUid,
      groupGid: stat.groupGid,
      mode: stat.mode,
      acl: entries,
    };
    let decision;
    const view = this.users && this.users.hasUser(username)
      ? this.users.getUser(username)
      : null;
    const kernelView = (() => {
      try {
        return this.permissions.getUser(username);
      } catch {
        return null;
      }
    })();
    const uid = view?.uid ?? kernelView?.uid;
    const groupIds = view?.groups ?? kernelView?.groups ?? [];
    const privileged = uid === 0
      || (kernelView?.capabilities ?? []).includes("CAP_DAC_OVERRIDE");
    if (!privileged && uid !== undefined && !(view?.disabled)) {
      const userEntry = entries.find((entry) => entry.kind === "user" && entry.id === uid);
      if (userEntry) {
        const bits = permsToBits(userEntry.perms);
        decision = bits & ACTION_BIT[action]
          ? { allowed: true, reason: "named-user acl grant", via: "acl" }
          : { allowed: false, reason: "named-user acl entry lacks the permission", via: "acl" };
      } else {
        const groupEntries = entries.filter(
          (entry) => entry.kind === "group" && groupIds.includes(entry.id),
        );
        if (groupEntries.length > 0) {
          const granted = groupEntries.some(
            (entry) => permsToBits(entry.perms) & ACTION_BIT[action],
          );
          const denied = groupEntries.some((entry) => permsToBits(entry.perms) === 0);
          if (granted) decision = { allowed: true, reason: "group acl grant", via: "acl" };
          else if (denied) decision = { allowed: false, reason: "group acl deny", via: "acl" };
        }
      }
    }
    if (!decision) {
      try {
        decision = this.permissions.checkAccess(username, { ...resource, acl: [] }, action);
      } catch (error) {
        if (view) {
          decision = this._checkWithView(view, { ...resource, acl: [] }, action);
        } else {
          throw error;
        }
      }
    }
    if (decision.allowed && (decision.via === "acl" || decision.via === "group")) {
      const mask = this.masks.get(path);
      if (mask !== undefined && !(mask & ACTION_BIT[action])) {
        return { allowed: false, reason: `ACL mask ${bitsToPerms(mask)} caps ${action}`, via: "mask" };
      }
    }
    return decision;
  }
  _checkWithView(view, resource, action) {
    if (view.disabled) return { allowed: false, reason: "account disabled", via: "disabled" };
    for (const entry of resource.acl) {
      const matches = (entry.kind === "user" && entry.id === view.uid)
        || (entry.kind === "group" && view.groups.includes(entry.id));
      if (!matches) continue;
      const bits = permsToBits(entry.perms);
      if (bits & ACTION_BIT[action]) return { allowed: true, reason: "acl grant", via: "acl" };
      if (bits === 0) return { allowed: false, reason: "acl deny", via: "acl" };
    }
    const shift = view.uid === resource.ownerUid ? 6 : view.groups.includes(resource.groupGid) ? 3 : 0;
    const klass = shift === 6 ? "owner" : shift === 3 ? "group" : "other";
    const allowed = ((resource.mode >> shift) & ACTION_BIT[action]) !== 0;
    return { allowed, reason: allowed ? `${klass} mode bits` : `${klass} lacks ${action}`, via: klass };
  }
  require(username, path, action, options = {}) {
    const decision = this.check(username, path, action, { ...options, audit: options.audit ?? true });
    if (!decision.allowed) {
      throw serr("EACCES", `${username} may not ${action} ${path} (${decision.reason})`, decision);
    }
    return decision;
  }
  canRead(username, path) {
    return this.check(username, path, "read").allowed;
  }
  canWrite(username, path) {
    return this.check(username, path, "write").allowed;
  }
  canExecute(username, path) {
    return this.check(username, path, "execute").allowed;
  }
  effectivePerms(username, path) {
    let bits = 0;
    const decisions = {};
    for (const action of ACTIONS) {
      decisions[action] = this.check(username, path, action);
      if (decisions[action].allowed) bits |= ACTION_BIT[action];
    }
    return { path: normalizePath(path), username, bits, perms: bitsToPerms(bits), decisions };
  }
  explain(username, path, action) {
    const decision = this.check(username, path, action);
    const acl = this.getAcl(path);
    const lines = [
      `${username} ${action} ${acl.path}: ${decision.allowed ? "ALLOW" : "DENY"} (${decision.reason}, via ${decision.via})`,
      `owner uid=${acl.ownerUid} group gid=${acl.groupGid} mode=${acl.modeString} (${acl.mode.toString(8)})`,
    ];
    for (const entry of acl.entries) lines.push(`acl ${entry.kind}:${entry.id} ${entry.perms}`);
    for (const entry of acl.inherited) lines.push(`inherited ${entry.kind}:${entry.id} ${entry.perms} from ${entry.from}`);
    if (acl.mask) lines.push(`mask ${acl.mask}`);
    return { decision, acl, text: lines.join("\n") };
  }
  chmod(actor, path, mode) {
    const normalized = normalizePath(path);
    this._requireAdminOrOwner(actor, normalized);
    const parsed = typeof mode === "string" && /^[ugoa]*[+\-=]/.test(mode) && !/^[0-7]+$/.test(mode)
      ? mode
      : parseMode(mode);
    const result = this.vfs.chmod(normalized, parsed, { user: actor === "root" ? 0 : undefined });
    this._audit("acl.chmod", { actor, target: normalized, outcome: "success", detail: { mode: formatMode(result.mode) } });
    return result;
  }
  chown(actor, path, ownerSpec, groupSpec) {
    const normalized = normalizePath(path);
    const actorView = this.resolveActor(actor);
    const isAdmin = this.users ? this.users.isAdmin(actor) : actorView.uid === 0;
    if (actorView.uid !== 0 && !isAdmin) throw serr("EPERM", "only root or an admin may chown");
    const ownerUid = ownerSpec === undefined || ownerSpec === null
      ? undefined
      : this.resolvePrincipal(`user:${ownerSpec}`).id;
    const groupGid = groupSpec === undefined || groupSpec === null
      ? undefined
      : this.resolvePrincipal(`group:${groupSpec}`).id;
    const result = this.vfs.chown(normalized, ownerUid, groupGid, { user: 0 });
    this._audit("acl.chown", {
      actor,
      target: normalized,
      outcome: "success",
      detail: { ownerUid: result.ownerUid, groupGid: result.groupGid },
    });
    return result;
  }
  createDir(actor, path, options = {}) {
    const normalized = normalizePath(path);
    const parent = dirname(normalized);
    if (actor !== "root") this.require(actor, parent, "write");
    const actorView = this.resolveActor(actor);
    const parentStat = this._stat(parent);
    const inheritGroup = (parentStat.mode & 0o2000) !== 0;
    const result = this.vfs.mkdir(normalized, {
      mode: options.mode ?? 0o755,
      ownerUid: actorView.uid,
      groupGid: inheritGroup ? parentStat.groupGid : actorView.primaryGid,
    });
    this._applyInherited(normalized);
    const parentDefaults = this.defaults.get(parent);
    if (parentDefaults && parentDefaults.length > 0) {
      this.defaults.set(normalized, parentDefaults.map((entry) => ({ ...entry })));
    }
    this._audit("acl.mkdir", { actor, target: normalized, outcome: "success" });
    return result;
  }
  createFile(actor, path, data, options = {}) {
    const normalized = normalizePath(path);
    const parent = dirname(normalized);
    if (actor !== "root") this.require(actor, parent, "write");
    const actorView = this.resolveActor(actor);
    const parentStat = this._stat(parent);
    const inheritGroup = (parentStat.mode & 0o2000) !== 0;
    const result = this.vfs.writeFile(normalized, data, {
      mode: options.mode ?? 0o644,
      ownerUid: actorView.uid,
      groupGid: inheritGroup ? parentStat.groupGid : actorView.primaryGid,
    });
    this._applyInherited(normalized);
    this._audit("acl.createFile", { actor, target: normalized, outcome: "success", detail: { bytes: result.bytesWritten } });
    return result;
  }
  _applyInherited(path) {
    const inherited = this.inheritedEntries(path);
    if (inherited.length === 0) return;
    const stat = this._stat(path);
    const explicit = new Map((stat.acl ?? []).map((entry) => [`${entry.kind}:${entry.id}`, entry]));
    for (const entry of inherited) {
      const key = `${entry.kind}:${entry.id}`;
      if (!explicit.has(key)) explicit.set(key, { kind: entry.kind, id: entry.id, perms: entry.bits });
    }
    this.vfs.setAcl(path, [...explicit.values()]);
  }
  applyRecursive(actor, rootPath, operation) {
    const normalized = normalizePath(rootPath);
    this._requireAdminOrOwner(actor, normalized);
    const touched = [];
    for (const entry of this.vfs.walk(normalized)) {
      operation(entry.path, entry);
      touched.push(entry.path);
    }
    this._audit("acl.recursive", {
      actor,
      target: normalized,
      outcome: "success",
      detail: { touched: touched.length },
    });
    return touched;
  }
  grantRecursive(actor, rootPath, principalSpec, perms) {
    return this.applyRecursive(actor, rootPath, (path) => {
      const principal = this.resolvePrincipal(principalSpec);
      const stat = this._stat(path);
      const entries = (stat.acl ?? []).filter((e) => !(e.kind === principal.kind && e.id === principal.id));
      entries.push({ kind: principal.kind, id: principal.id, perms: permsToBits(perms) });
      this.vfs.setAcl(path, entries);
    });
  }
  canDelete(username, path) {
    const normalized = normalizePath(path);
    const parent = dirname(normalized);
    const parentStat = this._stat(parent);
    const writeParent = this.check(username, parent, "write");
    if (!writeParent.allowed) return { allowed: false, reason: `no write on parent ${parent}`, via: "parent" };
    if ((parentStat.mode & 0o1000) !== 0) {
      const view = this.resolveActor(username);
      const stat = this._stat(normalized);
      const isAdmin = this.users ? this.users.isAdmin(username) : false;
      if (view.uid !== 0 && view.uid !== stat.ownerUid && view.uid !== parentStat.ownerUid && !isAdmin) {
        return { allowed: false, reason: "sticky bit: only the owner may delete", via: "sticky" };
      }
    }
    return { allowed: true, reason: "write on parent directory", via: "parent" };
  }
  executionOwner(username, path) {
    const stat = this._stat(path);
    const decision = this.check(username, path, "execute");
    if (!decision.allowed) return { allowed: false, reason: decision.reason, effectiveUid: null };
    const view = this.resolveActor(username);
    const setuid = (stat.mode & 0o4000) !== 0;
    const setgid = (stat.mode & 0o2000) !== 0;
    return {
      allowed: true,
      setuid,
      setgid,
      effectiveUid: setuid ? stat.ownerUid : view.uid,
      effectiveGid: setgid ? stat.groupGid : view.primaryGid,
    };
  }
  findAccessible(username, rootPath, action) {
    assertOneOf(action, ACTIONS, "action");
    const out = [];
    for (const entry of this.vfs.walk(normalizePath(rootPath))) {
      try {
        if (this.check(username, entry.path, action).allowed) out.push(entry.path);
      } catch {
        continue;
      }
    }
    return out.sort();
  }
  worldWritable(rootPath = "/") {
    const out = [];
    for (const entry of this.vfs.walk(normalizePath(rootPath))) {
      if ((entry.mode & 0o002) !== 0) out.push({ path: entry.path, mode: formatMode(entry.mode), type: entry.type });
    }
    return out;
  }
  serialize() {
    return {
      defaults: [...this.defaults.entries()].map(([path, entries]) => ({ path, entries })),
      masks: [...this.masks.entries()].map(([path, bits]) => ({ path, bits })),
    };
  }
  restore(data) {
    this.defaults = new Map((data?.defaults ?? []).map((row) => [row.path, row.entries]));
    this.masks = new Map((data?.masks ?? []).map((row) => [row.path, row.bits]));
    return this;
  }
  join(base, name) {
    return joinPath(base, name);
  }
  parentOf(path) {
    return dirname(normalizePath(path));
  }
  nameOf(path) {
    return basename(normalizePath(path));
  }
}
