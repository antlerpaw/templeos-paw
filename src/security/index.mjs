import { PermissionManager } from "../kernel/permissions.mjs";
import { VFS } from "../kernel/vfs.mjs";
import { serr, normalizeClock } from "./errors.mjs";
import { AuditLog } from "./audit.mjs";
import { UserStore } from "./users.mjs";
import { SessionManager } from "./sessions.mjs";
import { AclService } from "./acl.mjs";
import { RateLimitPolicy } from "./ratelimit.mjs";
import { TotpManager } from "./totp.mjs";
import { FileCipher, UserVault } from "./filecrypto.mjs";
import { PawSandbox, SandboxPolicy } from "./sandbox.mjs";
import { PasswordPolicy } from "./password-policy.mjs";
export * from "./errors.mjs";
export * from "./password-policy.mjs";
export * from "./audit.mjs";
export * from "./users.mjs";
export * from "./sessions.mjs";
export * from "./acl.mjs";
export * from "./ratelimit.mjs";
export * from "./totp.mjs";
export * from "./filecrypto.mjs";
export * from "./sandbox.mjs";
export class SecuritySystem {
  constructor(options = {}) {
    this.now = normalizeClock(options.now);
    this.audit = options.audit ?? new AuditLog({ now: this.now, maxEntries: options.auditMaxEntries });
    this.permissions = options.permissions ?? new PermissionManager();
    this.vfs = options.vfs ?? new VFS({ permissions: this.permissions });
    if (!this.vfs.permissions) this.vfs.permissions = this.permissions;
    this.policy = options.policy instanceof PasswordPolicy
      ? options.policy
      : new PasswordPolicy(options.policy ?? {});
    this.users = options.users ?? new UserStore({
      now: this.now,
      audit: this.audit,
      permissions: this.permissions,
      policy: this.policy,
      iterations: options.iterations,
      lockout: options.lockout,
      randomBytes: options.randomBytes,
    });
    this.sessions = options.sessions ?? new SessionManager({
      now: this.now,
      audit: this.audit,
      secret: options.sessionSecret,
      ttlMs: options.sessionTtlMs,
      refreshTtlMs: options.refreshTtlMs,
      idleTtlMs: options.idleTtlMs,
      maxSessionsPerUser: options.maxSessionsPerUser,
      randomBytes: options.randomBytes,
    });
    this.acl = options.acl ?? new AclService({
      vfs: this.vfs,
      permissions: this.permissions,
      users: this.users,
      audit: this.audit,
      now: this.now,
    });
    this.rateLimit = options.rateLimit ?? new RateLimitPolicy({
      now: this.now,
      audit: this.audit,
      ...(options.rateLimitOptions ?? {}),
    });
    this.totp = options.totp ?? new TotpManager({
      now: this.now,
      audit: this.audit,
      randomBytes: options.randomBytes,
      issuer: options.totpIssuer,
    });
    this.cipher = options.cipher ?? new FileCipher({
      now: this.now,
      audit: this.audit,
      iterations: options.iterations,
      randomBytes: options.randomBytes,
    });
    this.vault = options.vault ?? new UserVault({
      vfs: this.vfs,
      acl: this.acl,
      cipher: this.cipher,
      audit: this.audit,
    });
    this.sandbox = options.sandbox ?? new PawSandbox({
      vfs: this.vfs,
      acl: this.acl,
      users: this.users,
      audit: this.audit,
      host: options.host ?? {},
      now: this.now,
      policy: options.sandboxPolicy,
    });
    this.requireTotpForAdmins = Boolean(options.requireTotpForAdmins);
  }
  register(username, password, options = {}) {
    const user = this.users.register(username, password, options);
    const home = user.home;
    if (!this.vfs.exists(home)) {
      const parts = home.split("/").filter(Boolean);
      let current = "";
      for (const part of parts) {
        current = `${current}/${part}`;
        if (!this.vfs.exists(current)) {
          this.vfs.mkdir(current, { mode: 0o755, ownerUid: 0, groupGid: 0 });
        }
      }
      this.vfs.chown(home, user.uid, user.primaryGid, { user: 0 });
      this.vfs.chmod(home, 0o750, { user: 0 });
    }
    return user;
  }
  login(username, password, options = {}) {
    const source = options.source ?? "local";
    const gate = this.rateLimit.checkLogin(username, source);
    if (!gate.allowed) {
      this.audit.record("auth", "auth.rateLimited", {
        actor: username,
        outcome: "failure",
        severity: "warning",
        detail: { source, retryAfterMs: gate.retryAfterMs },
      });
      return { ok: false, reason: "rate-limited", retryAfterMs: gate.retryAfterMs };
    }
    const result = this.users.authenticate(username, password, { source });
    if (!result.ok) {
      this.rateLimit.recordLoginFailure(username, source);
      return result;
    }
    const user = result.user;
    const totpRequired = this.totp.isEnabled(username)
      || (this.requireTotpForAdmins && user.isAdmin && this.totp.isEnabled(username));
    if (totpRequired) {
      if (!options.totpCode && !options.backupCode) {
        return { ok: false, reason: "totp-required", user };
      }
      const verdict = options.backupCode
        ? this.totp.verifyBackupCode(username, options.backupCode)
        : this.totp.verify(username, options.totpCode);
      if (!verdict.ok) {
        this.rateLimit.recordLoginFailure(username, source);
        this.audit.record("auth", "auth.totpFailed", {
          actor: username,
          outcome: "failure",
          severity: "warning",
          detail: { reason: verdict.reason },
        });
        return { ok: false, reason: "totp-failed", detail: verdict.reason };
      }
    }
    this.rateLimit.recordLoginSuccess(username, source);
    const scopes = options.scopes ?? (user.isAdmin ? ["read", "write", "admin"] : ["read", "write"]);
    const session = this.sessions.create(username, {
      uid: user.uid,
      scopes,
      device: options.device ?? null,
      source,
      ttlMs: options.sessionTtlMs,
    });
    return {
      ok: true,
      user,
      token: session.token,
      refreshToken: session.refreshToken,
      session: session.session,
      expiresAt: session.expiresAt,
      mustChangePassword: result.mustChangePassword,
    };
  }
  logout(token, options = {}) {
    return this.sessions.revoke(token, { reason: options.reason ?? "logout", actor: options.actor });
  }
  authenticateToken(token, options = {}) {
    const verdict = this.sessions.tryVerify(token, options);
    if (!verdict.ok) return verdict;
    const username = verdict.session.username;
    if (!this.users.hasUser(username)) {
      this.sessions.revoke(verdict.session.sid, { reason: "user-deleted" });
      return { ok: false, reason: "user no longer exists", code: "EAUTH" };
    }
    const user = this.users.getUser(username);
    if (user.disabled) {
      this.sessions.revokeAllForUser(username, { reason: "account-disabled" });
      return { ok: false, reason: "account disabled", code: "EPERM" };
    }
    return { ok: true, user, session: verdict.session };
  }
  requireToken(token, scope) {
    const verdict = this.authenticateToken(token, { scope });
    if (!verdict.ok) throw serr(verdict.code ?? "EAUTH", verdict.reason);
    return verdict;
  }
  refreshSession(refreshToken, options = {}) {
    return this.sessions.refresh(refreshToken, options);
  }
  changePassword(username, currentPassword, newPassword, options = {}) {
    const user = this.users.changePassword(username, currentPassword, newPassword, options);
    if (options.revokeOtherSessions !== false) {
      this.sessions.revokeAllForUser(username, {
        reason: "password-changed",
        exceptSid: options.keepSid,
        actor: username,
      });
    }
    return user;
  }
  disableUser(username, options = {}) {
    const user = this.users.setDisabled(username, true, options);
    this.sessions.revokeAllForUser(username, { reason: "account-disabled", actor: options.actor });
    this.vault.lock(username);
    return user;
  }
  enableUser(username, options = {}) {
    return this.users.setDisabled(username, false, options);
  }
  deleteUser(username, options = {}) {
    this.sessions.revokeAllForUser(username, { reason: "user-deleted", actor: options.actor });
    this.vault.lock(username);
    if (this.totp.isEnabled(username)) this.totp.disable(username, null, { force: true, actor: options.actor });
    return this.users.deleteUser(username, options);
  }
  beginTotpEnrollment(username) {
    if (!this.users.hasUser(username)) throw serr("ENOENT", `no such user ${username}`);
    return this.totp.beginEnrollment(username);
  }
  confirmTotpEnrollment(username, code) {
    const result = this.totp.confirmEnrollment(username, code);
    if (result.ok) this.users.setTotpEnabled(username, true);
    return result;
  }
  disableTotp(username, code, options = {}) {
    const result = this.totp.disable(username, code, options);
    if (result.ok) this.users.setTotpEnabled(username, false);
    return result;
  }
  authorize(username, path, action, options = {}) {
    return this.acl.check(username, path, action, { audit: options.audit ?? true });
  }
  requireAccess(username, path, action) {
    return this.acl.require(username, path, action);
  }
  readFileAs(username, path) {
    this.acl.require(username, path, "read");
    return this.vfs.readFile(path, { user: username });
  }
  readTextAs(username, path) {
    return new TextDecoder().decode(this.readFileAs(username, path));
  }
  writeFileAs(username, path, data, options = {}) {
    const parent = path.slice(0, path.lastIndexOf("/")) || "/";
    if (this.vfs.exists(path)) this.acl.require(username, path, "write");
    else this.acl.require(username, parent, "write");
    const user = this.users.getUser(username);
    return this.vfs.writeFile(path, data, {
      mode: options.mode ?? 0o644,
      ownerUid: user.uid,
      groupGid: user.primaryGid,
    });
  }
  runSandboxed(source, options = {}) {
    if (options.username) this.rateLimit.requireSandboxRun(options.username);
    return this.sandbox.run(source, options);
  }
  tryRunSandboxed(source, options = {}) {
    try {
      if (options.username) this.rateLimit.requireSandboxRun(options.username);
    } catch (error) {
      return { ok: false, code: error.code, reason: error.message, output: [], stats: null };
    }
    return this.sandbox.tryRun(source, options);
  }
  encryptUserFile(username, password, path, plaintext, options = {}) {
    this.vault.unlock(username, password, options);
    try {
      const user = this.users.getUser(username);
      return this.vault.encryptToFile(username, path, plaintext, {
        ownerUid: user.uid,
        groupGid: user.primaryGid,
        ...options,
      });
    } finally {
      if (!options.keepUnlocked) this.vault.lock(username);
    }
  }
  decryptUserFile(username, password, path, options = {}) {
    this.vault.unlock(username, password, options);
    try {
      return this.vault.decryptTextFromFile(username, path);
    } finally {
      if (!options.keepUnlocked) this.vault.lock(username);
    }
  }
  healthCheck() {
    const auditCheck = this.audit.verify();
    const sessionCleanup = this.sessions.cleanup();
    const pruned = this.rateLimit.prune();
    return {
      ok: auditCheck.ok,
      audit: auditCheck,
      users: this.users.stats(),
      sessions: this.sessions.stats(),
      sessionCleanup,
      rateLimitPruned: pruned,
      sandbox: this.sandbox.stats(),
      worldWritable: this.acl.worldWritable("/"),
    };
  }
  serialize() {
    return {
      format: "templeos-paw-security/1",
      users: this.users.serialize(),
      sessions: this.sessions.serialize(),
      audit: this.audit.serialize(),
      totp: this.totp.serialize(),
      acl: this.acl.serialize(),
      permissions: this.permissions.serialize(),
    };
  }
  stats() {
    return {
      users: this.users.stats(),
      sessions: this.sessions.stats(),
      audit: this.audit.stats(),
      rateLimit: this.rateLimit.stats(),
      sandbox: this.sandbox.stats(),
    };
  }
}
export function createSecuritySystem(options = {}) {
  return new SecuritySystem(options);
}
export { SandboxPolicy };
