import test from "node:test";
import assert from "node:assert/strict";
import {
  SecuritySystem, PasswordPolicy, AuditLog, SessionManager, UserStore,
  TotpManager, totp, verifyTotp, FileCipher, TokenBucketLimiter,
  SlidingWindowLimiter, SandboxPolicy, analyzeSource, permsToBits, bitsToPerms,
} from "../src/security/index.mjs";

const GOOD = "Chmura-Paw-42-ksiezyc";
const GOOD2 = "Sata-Andagi-7-ogonek";
function makeSystem(extra = {}) {
  let now = 1_700_000_000_000;
  const system = new SecuritySystem({
    now: () => now,
    iterations: 800,
    sessionSecret: "test-session-secret-0123456789abcdef",
    lockout: { maxFailures: 3, baseLockMs: 60_000, maxLockMs: 600_000, failureWindowMs: 900_000 },
    sessionTtlMs: 60_000,
    idleTtlMs: 30_000,
    ...extra,
  });
  return { system, advance: (ms) => { now += ms; }, now: () => now };
}

test("password policy rejects weak and common passwords, accepts a passphrase", () => {
  const policy = new PasswordPolicy();
  assert.equal(policy.evaluate("password123").ok, false);
  assert.equal(policy.evaluate("short").ok, false);
  assert.equal(policy.evaluate("aaaaaaaaaaaa").ok, false);
  assert.equal(policy.evaluate("Abcdefghij1").ok, false);
  const good = policy.evaluate(GOOD, { username: "osaka" });
  assert.equal(good.ok, true, JSON.stringify(good.problems));
  assert.ok(good.entropyBits >= 45);
  assert.equal(policy.evaluate("Osaka-Cloud-42-x", { username: "osaka" }).ok, false);
});

test("registration, login, wrong password and lockout with expiry", () => {
  const { system, advance } = makeSystem();
  const user = system.register("osaka", GOOD, { displayName: "Osaka" });
  assert.ok(user.uid >= 1000);
  assert.ok(system.vfs.exists("/home/osaka"));
  assert.throws(() => system.register("osaka", GOOD2), /already exists/);
  assert.throws(() => system.register("root", GOOD2), /reserved/);
  assert.throws(() => system.register("chiyo", "weak"), /password rejected/);
  const bad1 = system.login("osaka", "Wrong-Password-99");
  assert.equal(bad1.ok, false);
  assert.equal(bad1.reason, "invalid-credentials");
  assert.equal(system.login("ghost", GOOD).reason, "invalid-credentials");
  system.login("osaka", "Wrong-Password-99");
  const bad3 = system.login("osaka", "Wrong-Password-99");
  assert.equal(bad3.reason, "account-locked");
  const locked = system.login("osaka", GOOD);
  assert.equal(locked.ok, false);
  assert.equal(locked.reason, "account-locked");
  assert.ok(system.users.lockStatus("osaka").locked);
  advance(61_000);
  const ok = system.login("osaka", GOOD);
  assert.equal(ok.ok, true);
  assert.ok(ok.token.includes("."));
  assert.equal(system.authenticateToken(ok.token).user.name, "osaka");
});

test("groups CRUD and membership mirror into kernel permissions", () => {
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  system.register("chiyo", GOOD2);
  system.users.createGroup("snack-club", { description: "sata andagi fans" });
  system.users.addUserToGroup("osaka", "snack-club");
  assert.equal(system.users.isInGroup("osaka", "snack-club"), true);
  assert.equal(system.permissions.getUser("osaka").groupNames.includes("snack-club"), true);
  assert.deepEqual(system.users.getGroup("snack-club").memberNames, ["osaka"]);
  system.users.removeUserFromGroup("osaka", "snack-club");
  assert.equal(system.users.isInGroup("osaka", "snack-club"), false);
  assert.throws(() => system.users.removeUserFromGroup("osaka", "osaka"), /primary group/);
  assert.throws(() => system.users.deleteGroup("users"), /system group/);
  system.users.deleteGroup("snack-club");
  assert.equal(system.users.hasGroup("snack-club"), false);
  system.users.addUserToGroup("chiyo", "admins");
  assert.equal(system.users.isAdmin("chiyo"), true);
});

test("password change enforces history and revokes other sessions", () => {
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  const first = system.login("osaka", GOOD);
  const second = system.login("osaka", GOOD);
  assert.throws(() => system.changePassword("osaka", "nope-nope-nope", GOOD2), /does not match/);
  assert.throws(() => system.changePassword("osaka", GOOD, GOOD), /differ/);
  system.changePassword("osaka", GOOD, GOOD2, { keepSid: second.session.sid });
  assert.equal(system.authenticateToken(first.token).ok, false);
  assert.equal(system.authenticateToken(second.token).ok, true);
  assert.equal(system.login("osaka", GOOD).ok, false);
  assert.equal(system.login("osaka", GOOD2).ok, true);
  assert.throws(
    () => system.users.changePassword("osaka", GOOD2, GOOD),
    /used recently/,
  );
});

test("sessions expire, refresh rotates, reuse revokes, revoke works", () => {
  const { system, advance } = makeSystem();
  system.register("osaka", GOOD);
  const login = system.login("osaka", GOOD);
  advance(31_000);
  assert.equal(system.authenticateToken(login.token).ok, false);
  const login2 = system.login("osaka", GOOD);
  const refreshed = system.refreshSession(login2.refreshToken);
  assert.ok(refreshed.token);
  assert.notEqual(refreshed.refreshToken, login2.refreshToken);
  assert.equal(system.authenticateToken(refreshed.token).ok, true);
  assert.throws(() => system.refreshSession(login2.refreshToken), /reuse/);
  assert.equal(system.authenticateToken(refreshed.token).ok, false);
  const login3 = system.login("osaka", GOOD);
  system.logout(login3.token);
  assert.equal(system.authenticateToken(login3.token).ok, false);
  const tampered = `${login3.token.slice(0, -2)}xx`;
  assert.equal(system.sessions.tryVerify(tampered).ok, false);
  advance(120_000);
  const login4 = system.login("osaka", GOOD);
  advance(61_000);
  assert.equal(system.sessions.tryVerify(login4.token).ok, false);
});

test("session scopes are enforced", () => {
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  const login = system.login("osaka", GOOD, { scopes: ["read"] });
  assert.equal(system.sessions.hasScope(login.token, "read"), true);
  assert.equal(system.sessions.hasScope(login.token, "admin"), false);
  assert.throws(() => system.requireToken(login.token, "admin"), /lacks scope/);
});

test("ACL grants, denies, group access and ancestor traversal", () => {
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  system.register("chiyo", GOOD2);
  system.users.createGroup("snack-club");
  system.users.addUserToGroup("chiyo", "snack-club");
  system.vfs.mkdir("/shared", { mode: 0o755, ownerUid: 0, groupGid: 0 });
  const osaka = system.users.getUser("osaka");
  system.vfs.writeFile("/shared/secret.txt", "sata andagi recipe", {
    mode: 0o600,
    ownerUid: osaka.uid,
    groupGid: osaka.primaryGid,
  });
  assert.equal(system.acl.canRead("osaka", "/shared/secret.txt"), true);
  assert.equal(system.acl.canRead("chiyo", "/shared/secret.txt"), false);
  assert.throws(() => system.readTextAs("chiyo", "/shared/secret.txt"), /may not read/);
  system.acl.grant("/shared/secret.txt", "group:snack-club", "r--", { actor: "osaka" });
  assert.equal(system.acl.canRead("chiyo", "/shared/secret.txt"), true);
  assert.equal(system.readTextAs("chiyo", "/shared/secret.txt"), "sata andagi recipe");
  assert.equal(system.acl.canWrite("chiyo", "/shared/secret.txt"), false);
  system.acl.deny("/shared/secret.txt", "user:chiyo", { actor: "osaka" });
  assert.equal(system.acl.canRead("chiyo", "/shared/secret.txt"), false);
  system.acl.revoke("/shared/secret.txt", "user:chiyo", { actor: "osaka" });
  assert.equal(system.acl.canRead("chiyo", "/shared/secret.txt"), true);
  system.vfs.chmod("/shared", 0o700, { user: 0 });
  const blocked = system.acl.check("chiyo", "/shared/secret.txt", "read");
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.via, "ancestor");
  const explained = system.acl.explain("osaka", "/shared/secret.txt", "read");
  assert.match(explained.text, /ALLOW|DENY/);
  assert.equal(permsToBits("rwx"), 7);
  assert.equal(bitsToPerms(5), "r-x");
});

test("default ACL inheritance applies to new files and directories", () => {
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  system.register("chiyo", GOOD2);
  system.acl.createDir("osaka", "/home/osaka/club");
  system.acl.grant("/home/osaka", "user:chiyo", "--x", { actor: "osaka" });
  system.acl.setDefaultAcl("/home/osaka/club", [
    { principal: "user:chiyo", perms: "r--" },
  ], { actor: "osaka" });
  system.acl.createFile("osaka", "/home/osaka/club/notes.txt", "hello clouds", { mode: 0o600 });
  assert.equal(system.acl.canRead("chiyo", "/home/osaka/club/notes.txt"), true);
  assert.equal(system.acl.canWrite("chiyo", "/home/osaka/club/notes.txt"), false);
  const inherited = system.acl.inheritedEntries("/home/osaka/club/notes.txt");
  assert.ok(inherited.some((entry) => entry.kind === "user"));
  system.acl.createDir("osaka", "/home/osaka/club/inner");
  assert.ok(system.acl.getDefaultAcl("/home/osaka/club/inner").length >= 1);
});

test("audit hash-chain verifies, detects tampering, queries and exports", () => {
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  system.login("osaka", "Wrong-Password-99");
  system.login("osaka", GOOD);
  const check = system.audit.verify();
  assert.equal(check.ok, true);
  assert.ok(check.checked >= 3);
  const failures = system.audit.query({ category: "auth", outcome: "failure" });
  assert.ok(failures.total >= 1);
  const exported = system.audit.exportJson();
  const restored = AuditLog.importJson(exported);
  assert.equal(restored.verify().ok, true);
  assert.equal(restored.headHash, system.audit.headHash);
  const tamperedData = JSON.parse(exported);
  tamperedData.entries[1].actor = "mallory";
  assert.throws(() => AuditLog.importJson(JSON.stringify(tamperedData)), /verification/);
  const broken = system.audit.entries.map((entry) => ({ ...entry }));
  broken[0] = { ...broken[0], event: "forged.event" };
  assert.equal(system.audit.verify(broken).ok, false);
  assert.match(system.audit.exportCsv(), /seq,at,iso,category/);
  assert.match(system.audit.exportText(), /auth\.login/);
  const redacted = system.audit.record("auth", "auth.test", {
    actor: "osaka",
    detail: { password: "should-not-appear", note: "visible" },
  });
  assert.equal(redacted.detail.password, "[redacted]");
  assert.equal(redacted.detail.note, "visible");
});

test("sandbox blocks fs and network without capability, allows with capability", () => {
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  system.writeFileAs("osaka", "/home/osaka/note.txt", "clouds are soft");
  const denied = system.tryRunSandboxed('print(fs.read("/home/osaka/note.txt"))', {
    username: "osaka",
    capabilities: ["print"],
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, "ESANDBOX");
  const allowed = system.runSandboxed('print(fs.read("/home/osaka/note.txt"))', {
    username: "osaka",
    capabilities: ["print", "fs.read"],
  });
  assert.deepEqual(allowed.output, ["clouds are soft"]);
  assert.equal(allowed.stats.fsReads, 1);
  const written = system.runSandboxed('fs.write("/home/osaka/out.txt", "from pawlang")', {
    username: "osaka",
    capabilities: ["fs.write"],
  });
  assert.equal(written.stats.fsWrites, 1);
  assert.equal(system.readTextAs("osaka", "/home/osaka/out.txt"), "from pawlang");
  const net = system.tryRunSandboxed('print(net.fetch("https://example.invalid"))', {
    username: "osaka",
    capabilities: ["print"],
  });
  assert.equal(net.ok, false);
  assert.match(net.reason, /network/);
  const escape = system.tryRunSandboxed('print(fs.read("/etc/passwd"))', {
    username: "osaka",
    capabilities: ["print", "fs.read"],
  });
  assert.equal(escape.ok, false);
  assert.match(escape.reason, /outside the sandbox roots/);
});

test("sandbox enforces step, memory, output and beep limits plus whitelist", () => {
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  const loop = system.tryRunSandboxed("let x = 0\nwhile true { x += 1 }", {
    username: "osaka",
    capabilities: ["print"],
    limits: { maxSteps: 5000 },
  });
  assert.equal(loop.ok, false);
  assert.equal(loop.code, "ELIMIT");
  assert.match(loop.reason, /step limit/);
  const memory = system.tryRunSandboxed("let xs = range(100000)\nprint(len(xs))", {
    username: "osaka",
    capabilities: ["print"],
    limits: { maxMemoryBytes: 100_000, maxSteps: 1_000_000 },
  });
  assert.equal(memory.ok, false);
  assert.match(memory.reason, /memory limit/);
  const noisy = system.tryRunSandboxed('for i in 0..50 { print("beep cloud") }', {
    username: "osaka",
    capabilities: ["print"],
    limits: { maxOutputLines: 5 },
  });
  assert.equal(noisy.ok, false);
  assert.match(noisy.reason, /output line limit/);
  const beepDenied = system.tryRunSandboxed("beep(880, 100)", {
    username: "osaka",
    capabilities: ["print"],
  });
  assert.equal(beepDenied.ok, false);
  const beepOk = system.runSandboxed("beep(880, 100)\nprint(oracle(42))", {
    username: "osaka",
    capabilities: ["print", "beep", "oracle"],
  });
  assert.equal(beepOk.stats.beeps, 1);
  assert.equal(beepOk.stats.oracleCalls, 1);
  const notWhitelisted = system.tryRunSandboxed("print(sqrt(16))", {
    username: "osaka",
    capabilities: ["print"],
    whitelist: ["len"],
  });
  assert.equal(notWhitelisted.ok, false);
  assert.match(notWhitelisted.reason, /undefined variable/);
  const analysis = analyzeSource('print(fs.read("/x")) // net.fetch("y")');
  assert.ok(analysis.requiredCapabilities.includes("fs.read"));
  assert.equal(analysis.requiredCapabilities.includes("network"), false);
  assert.equal(SandboxPolicy.lockedDown().has("print"), false);
});

test("TOTP enrollment, correct and wrong codes, replay and backup codes", () => {
  const { system, advance, now } = makeSystem();
  system.register("osaka", GOOD);
  const enrollment = system.beginTotpEnrollment("osaka");
  assert.match(enrollment.uri, /^otpauth:\/\/totp\//);
  assert.ok(enrollment.secretBase32.length >= 16);
  const codeNow = totp(enrollment.secretBase32, now());
  assert.equal(verifyTotp(enrollment.secretBase32, codeNow, { atMs: now() }).ok, true);
  assert.equal(verifyTotp(enrollment.secretBase32, "000000", { atMs: now() }).ok, codeNow === "000000");
  const wrong = codeNow === "111111" ? "222222" : "111111";
  assert.equal(system.confirmTotpEnrollment("osaka", wrong).ok, false);
  const confirmed = system.confirmTotpEnrollment("osaka", codeNow);
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.backupCodes.length, 8);
  assert.equal(system.users.getUser("osaka").totpEnabled, true);
  const needsTotp = system.login("osaka", GOOD);
  assert.equal(needsTotp.reason, "totp-required");
  const replay = system.login("osaka", GOOD, { totpCode: codeNow });
  assert.equal(replay.ok, false);
  advance(31_000);
  const freshCode = totp(enrollment.secretBase32, now());
  const login = system.login("osaka", GOOD, { totpCode: freshCode });
  assert.equal(login.ok, true, JSON.stringify(login));
  const backupLogin = system.login("osaka", GOOD, { backupCode: confirmed.backupCodes[0] });
  assert.equal(backupLogin.ok, true);
  const backupReuse = system.login("osaka", GOOD, { backupCode: confirmed.backupCodes[0] });
  assert.equal(backupReuse.ok, false);
  assert.equal(system.totp.backupCodesRemaining("osaka"), 7);
});

test("file encryption round-trip, tamper detection and vault files", () => {
  const cipher = new FileCipher({ iterations: 800 });
  const key = new Uint8Array(32).fill(7);
  const envelope = cipher.encryptText("sata andagi, warm and secret", key, { owner: "osaka", name: "note" });
  const opened = cipher.decryptText(envelope, key);
  assert.equal(opened.text, "sata andagi, warm and secret");
  assert.equal(opened.meta.owner, "osaka");
  const wrongKey = new Uint8Array(32).fill(9);
  assert.throws(() => cipher.decryptText(envelope, wrongKey), /authentication/);
  const tampered = Uint8Array.from(envelope);
  tampered[tampered.length - 40] ^= 0xff;
  assert.throws(() => cipher.decryptText(tampered, key), /authentication/);
  const byPassword = cipher.encryptWithPassword("cloud diary", "correct horse battery", { iterations: 800 });
  assert.equal(cipher.decryptWithPassword(byPassword, "correct horse battery").plaintext.length, 11);
  assert.throws(() => cipher.decryptWithPassword(byPassword, "wrong horse"), /authentication/);
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  system.encryptUserFile("osaka", GOOD, "/home/osaka/diary.pawenc", "dear cloud diary");
  const raw = system.vfs.readFile("/home/osaka/diary.pawenc");
  assert.equal(new TextDecoder().decode(raw).includes("dear cloud diary"), false);
  const decrypted = system.decryptUserFile("osaka", GOOD, "/home/osaka/diary.pawenc");
  assert.equal(decrypted.text, "dear cloud diary");
  assert.throws(
    () => system.decryptUserFile("osaka", GOOD2, "/home/osaka/diary.pawenc"),
    /authentication/,
  );
});

test("rate limiters deny bursts and recover over time", () => {
  let now = 1_000_000;
  const bucket = new TokenBucketLimiter({ now: () => now, capacity: 3, refillPerSecond: 1 });
  assert.equal(bucket.tryAcquire("osaka").allowed, true);
  assert.equal(bucket.tryAcquire("osaka").allowed, true);
  assert.equal(bucket.tryAcquire("osaka").allowed, true);
  const denied = bucket.tryAcquire("osaka");
  assert.equal(denied.allowed, false);
  assert.ok(denied.retryAfterMs > 0);
  now += 2000;
  assert.equal(bucket.tryAcquire("osaka").allowed, true);
  const window = new SlidingWindowLimiter({ now: () => now, limit: 2, windowMs: 10_000 });
  window.tryAcquire("src");
  window.tryAcquire("src");
  assert.equal(window.tryAcquire("src").allowed, false);
  now += 10_001;
  assert.equal(window.tryAcquire("src").allowed, true);
});

test("login rate limiting kicks in before lockout threshold is raised", () => {
  const { system } = makeSystem({
    lockout: { maxFailures: 100, baseLockMs: 1000, maxLockMs: 1000, failureWindowMs: 900_000 },
    rateLimitOptions: { loginAccountLimit: 3, loginSourceLimit: 100 },
  });
  system.register("osaka", GOOD);
  system.login("osaka", "Wrong-Password-99");
  system.login("osaka", "Wrong-Password-99");
  system.login("osaka", "Wrong-Password-99");
  const limited = system.login("osaka", GOOD);
  assert.equal(limited.ok, false);
  assert.equal(limited.reason, "rate-limited");
});

test("serialization round-trips users, sessions and totp state", () => {
  const { system, now } = makeSystem();
  system.register("osaka", GOOD);
  const login = system.login("osaka", GOOD);
  const snapshot = system.serialize();
  const users = UserStore.deserialize(snapshot.users, { now, iterations: 800 });
  assert.equal(users.authenticate("osaka", GOOD).ok, true);
  const sessions = SessionManager.deserialize(snapshot.sessions, {
    now,
    secret: "test-session-secret-0123456789abcdef",
  });
  assert.equal(sessions.tryVerify(login.token).ok, true);
  const totpManager = TotpManager.deserialize(snapshot.totp, { now });
  assert.equal(totpManager.isEnabled("osaka"), false);
  const health = system.healthCheck();
  assert.equal(health.ok, true);
  assert.equal(health.users.users, 1);
});

test("disabled users lose sessions and cannot log in or run sandbox code", () => {
  const { system } = makeSystem();
  system.register("osaka", GOOD);
  const login = system.login("osaka", GOOD);
  system.disableUser("osaka", { reason: "test" });
  assert.equal(system.authenticateToken(login.token).ok, false);
  assert.equal(system.login("osaka", GOOD).reason, "account-disabled");
  const run = system.tryRunSandboxed('print("hi")', { username: "osaka", capabilities: ["print"] });
  assert.equal(run.ok, false);
  system.enableUser("osaka");
  assert.equal(system.login("osaka", GOOD).ok, true);
});
