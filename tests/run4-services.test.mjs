import test from "node:test";
import assert from "node:assert/strict";
import {
  VirtualClock, formatDuration, parseDuration, Stopwatch, Deadline,
  parseIni, parseTomlLike, stringifyIni, ConfigStore, validateConfig,
  interpolateEnv, flattenConfig, coerceValue,
  Journal, LogForwarder, RateLimiter, levelValue, levelName,
  CronExpression, CronScheduler, parseCrontab, timezoneOffsetMinutes, nextInZone,
  UnitManager, parseUnitFile, splitUnitName, shouldRestart,
  ProcessSupervisor, HealthChecker, backoffDelay,
  UserDirectory, SessionManager,
  MessageBus, BusProxy, isValidBusName, parseMatchRule, matchRuleMatches,
  PackageRepository, PackageService, compareVersions, satisfiesConstraint,
  TimerService, CalendarExpression, analyzeCalendar,
  ServiceManager, createServiceManager,
} from "../src/services/index.mjs";

const T0 = Date.UTC(2026, 0, 5, 0, 0, 0);

test("clock schedules, intervals, cancel, tags", () => {
  const clock = new VirtualClock(1000);
  const seen = [];
  clock.schedule(500, () => seen.push("b"));
  const id = clock.schedule(100, () => seen.push("a"), { tag: "x" });
  clock.schedule(200, () => seen.push("gone"), { tag: "x" });
  assert.equal(clock.cancelByTag("x"), 2);
  assert.equal(clock.has(id), false);
  let ticks = 0;
  clock.every(1000, () => { ticks += 1; }, { maxFires: 3 });
  clock.advance(3500);
  assert.deepEqual(seen, ["b"]);
  assert.equal(ticks, 3);
  assert.equal(clock.now(), 4500);
  assert.throws(() => clock.advance(-1));
  assert.throws(() => clock.advanceTo(0));
});

test("clock runUntilIdle, stopwatch, deadline, durations", () => {
  const clock = new VirtualClock(0);
  clock.schedule(100, () => clock.schedule(100, () => {}));
  const result = clock.runUntilIdle();
  assert.equal(result.now, 200);
  const watch = new Stopwatch(clock);
  watch.start();
  clock.advance(1500);
  assert.equal(watch.lap("one").split, 1500);
  clock.advance(500);
  assert.equal(watch.stop(), 2000);
  assert.equal(watch.fastestLap().label, "one");
  const deadline = new Deadline(clock, 1000);
  assert.equal(deadline.remaining(), 1000);
  clock.advance(1000);
  assert.equal(deadline.expired(), true);
  assert.throws(() => deadline.throwIfExpired());
  assert.equal(parseDuration("1h 30min"), 5400000);
  assert.equal(parseDuration("90"), 90000);
  assert.equal(parseDuration("2d"), 172800000);
  assert.throws(() => parseDuration("3 frogs"));
  assert.equal(formatDuration(3661000), "1h 1m 1s");
  assert.equal(formatDuration(0), "0s");
});

test("config INI parse, types, duplicate list, stringify roundtrip", () => {
  const parsed = parseIni(`
# comment
title = paw ; trailing
[server]
port = 8080
debug = yes
ratio = 1.5
hosts = ["a", "b"]
[server.tls]
enabled = true
[paths]
path = /usr/bin
path = /bin
`, { duplicate: "list" });
  assert.equal(parsed.title, "paw");
  assert.equal(parsed.server.port, 8080);
  assert.equal(parsed.server.debug, true);
  assert.deepEqual(parsed.server.hosts, ["a", "b"]);
  assert.equal(parsed.server.tls.enabled, true);
  assert.deepEqual(parsed.paths.path, ["/usr/bin", "/bin"]);
  const text = stringifyIni(parsed);
  const reparsed = parseIni(text);
  assert.equal(reparsed.server.port, 8080);
  assert.equal(reparsed.server.tls.enabled, true);
  assert.throws(() => parseIni("[x]\nnoequals"));
  assert.throws(() => parseIni("[x]\na=1\na=2", { duplicate: "error" }));
});

test("config TOML-like, dotted keys, array tables, env interpolation", () => {
  const parsed = parseTomlLike(`
name = "paw"
count = 3
[owner]
name = "osaka"
tags = [
  "cute",
  "cloud",
]
[[items]]
id = 1
[[items]]
id = 2
`);
  assert.equal(parsed.owner.name, "osaka");
  assert.deepEqual(parsed.owner.tags, ["cute", "cloud"]);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[1].id, 2);
  const interpolated = interpolateEnv(
    { a: "${HOME}/x", b: "${MISSING:-fallback}", c: "$USER" },
    { HOME: "/home/paw", USER: "osaka" },
  );
  assert.equal(interpolated.a, "/home/paw/x");
  assert.equal(interpolated.b, "fallback");
  assert.equal(interpolated.c, "osaka");
});

test("ConfigStore watch, merge, validate, diff", () => {
  const store = new ConfigStore({ server: { port: 80 } });
  const events = [];
  store.watch("server", (e) => events.push(e.path));
  store.set("server.port", 443);
  store.loadIni("[server]\nhost = paw.local\n[log]\nlevel = info\n");
  assert.equal(store.get("server.port"), 443);
  assert.equal(store.get("server.host"), "paw.local");
  assert.ok(events.includes("server.port"));
  const validation = validateConfig(store.snapshot(), {
    "server.port": { type: "integer", required: true, min: 1, max: 65535 },
    "log.level": { type: "string", enum: ["info", "debug"] },
    "missing.key": { type: "string", required: true },
  });
  assert.equal(validation.ok, false);
  assert.equal(validation.errors.length, 1);
  store.requireValid({ "server.port": "integer" });
  const diff = store.diff({ server: { port: 8443, host: "paw.local" }, extra: 1 });
  assert.equal(diff.changed["server.port"].to, 8443);
  assert.equal(diff.added.extra, 1);
  assert.equal(flattenConfig({ a: { b: 1 } })["a.b"], 1);
  assert.equal(coerceValue("yes", "boolean"), true);
  assert.deepEqual(coerceValue("a, b", "list"), ["a", "b"]);
  assert.equal(store.unset("log.level"), true);
  assert.equal(store.has("log.level"), false);
});

test("journal levels, query filters, structured fields", () => {
  const clock = new VirtualClock(T0);
  const journal = new Journal(clock);
  journal.info("started", { UNIT: "a.service", PID: 10 });
  clock.advance(1000);
  journal.err("disk full", { UNIT: "a.service", PID: 10, errno: 28 });
  journal.warning("slow", { UNIT: "b.service" });
  journal.debug("trace detail", { UNIT: "b.service" });
  assert.equal(journal.query({ level: "warning" }).length, 2);
  assert.equal(journal.query({ unit: "a.service" }).length, 2);
  assert.equal(journal.query({ contains: "DISK" }).length, 1);
  assert.equal(journal.query({ fields: { errno: 28 } }).length, 1);
  assert.equal(journal.query({ since: T0 + 1000 }).length, 3);
  assert.equal(journal.tail(2)[1].message, "trace detail");
  assert.equal(levelValue("error"), 3);
  assert.equal(levelName(4), "warning");
  const stats = journal.stats();
  assert.equal(stats.byLevel.err, 1);
  assert.equal(stats.byUnit["a.service"], 2);
  assert.match(journal.formatEntry(journal.tail(1)[0]), /b\.service/);
  assert.equal(journal.verify().ok, true);
  journal.setMinLevel("warning");
  assert.equal(journal.info("dropped"), null);
  assert.equal(journal.dropped, 1);
});

test("journal rotation, vacuum, cursor, follow, sinks", () => {
  const clock = new VirtualClock(T0);
  const journal = new Journal(clock, { maxEntries: 6, maxArchives: 2 });
  const forwarded = [];
  const sinkId = journal.addSink((e) => forwarded.push(e.message), { maxLevel: "err" });
  for (let i = 0; i < 10; i += 1) {
    journal.log(i % 3 === 0 ? "err" : "info", `msg ${i}`, { UNIT: "x.service" });
    clock.advance(10);
  }
  assert.ok(journal.archives().length >= 1);
  assert.ok(journal.size <= 6);
  assert.ok(forwarded.length >= 3);
  assert.equal(journal.removeSink(sinkId), true);
  const all = journal.query({ includeArchives: true });
  const cursor = journal.cursorFor(all[2].seq);
  assert.ok(journal.sinceCursor(cursor).every((e) => e.seq > all[2].seq));
  const followed = [];
  const unfollow = journal.follow((e) => followed.push(e.message), { unit: "y.service" });
  journal.info("hello y", { UNIT: "y.service" });
  journal.info("hello z", { UNIT: "z.service" });
  unfollow();
  assert.deepEqual(followed, ["hello y"]);
  const vacuum = journal.vacuum({ keepArchives: 0 });
  assert.ok(vacuum.removedArchives >= 1);
});

test("log forwarder batching, disconnect queue, rate limiter", () => {
  const clock = new VirtualClock(T0);
  const journal = new Journal(clock);
  const batches = [];
  const forwarder = new LogForwarder(journal, (batch) => batches.push(batch.length), {
    batchSize: 3, capacity: 10,
  });
  journal.info("one");
  journal.info("two");
  assert.equal(forwarder.pending, 2);
  journal.info("three");
  assert.deepEqual(batches, [3]);
  forwarder.disconnect();
  journal.info("queued");
  assert.equal(forwarder.flush(), 0);
  assert.equal(forwarder.reconnect(), 1);
  assert.equal(forwarder.stats().sent, 4);
  forwarder.close();
  const limiter = new RateLimiter(clock, { burst: 2, intervalMs: 1000 });
  assert.equal(limiter.allow("a"), true);
  assert.equal(limiter.allow("a"), true);
  assert.equal(limiter.allow("a"), false);
  clock.advance(1000);
  assert.equal(limiter.allow("a"), true);
  assert.equal(limiter.suppressedCount(), 1);
});

test("cron parse fields, names, steps, descriptors, errors", () => {
  const expr = new CronExpression("*/15 9-17 * jan mon-fri");
  assert.deepEqual(expr.minute.values, [0, 15, 30, 45]);
  assert.deepEqual(expr.hour.values, [9, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.deepEqual(expr.month.values, [1]);
  assert.deepEqual(expr.dayOfWeek.values, [1, 2, 3, 4, 5]);
  assert.deepEqual(new CronExpression("@daily").hour.values, [0]);
  assert.equal(CronExpression.isValid("61 * * * *"), false);
  assert.equal(CronExpression.isValid("* * * *"), false);
  assert.throws(() => new CronExpression("@reboot"));
  assert.match(expr.describe(), /minute 0,15,30,45/);
});

test("cron next/previous, dom-dow OR rule, ranges between", () => {
  const daily = new CronExpression("30 4 * * *");
  assert.equal(daily.next(T0), Date.UTC(2026, 0, 5, 4, 30));
  assert.equal(daily.next(Date.UTC(2026, 0, 5, 4, 30)), Date.UTC(2026, 0, 6, 4, 30));
  assert.equal(daily.previous(Date.UTC(2026, 0, 5, 4, 30)), Date.UTC(2026, 0, 4, 4, 30));
  const weekdays = new CronExpression("0 9 * * mon-fri");
  const saturday = Date.UTC(2026, 0, 10, 10, 0);
  assert.equal(weekdays.next(saturday), Date.UTC(2026, 0, 12, 9, 0));
  const orRule = new CronExpression("0 0 1 * mon");
  assert.equal(orRule.matches(Date.UTC(2026, 0, 5, 0, 0)), true);
  assert.equal(orRule.matches(Date.UTC(2026, 1, 1, 0, 0)), true);
  assert.equal(orRule.matches(Date.UTC(2026, 0, 6, 0, 0)), false);
  const runs = new CronExpression("0 * * * *").runsBetween(T0, T0 + 3 * 3600000);
  assert.equal(runs.length, 4);
  const leap = new CronExpression("0 0 29 2 *");
  assert.equal(leap.next(Date.UTC(2027, 0, 1)), Date.UTC(2028, 1, 29));
  const withSeconds = new CronExpression("*/20 * * * * *");
  assert.equal(withSeconds.next(T0), T0 + 20000);
});

test("cron timezone offset and nextInZone", () => {
  const winter = Date.UTC(2026, 0, 15, 12, 0);
  assert.equal(timezoneOffsetMinutes("Europe/Warsaw", winter), 60);
  assert.equal(timezoneOffsetMinutes("UTC", winter), 0);
  const next = nextInZone("0 9 * * *", Date.UTC(2026, 0, 15, 0, 0), "Europe/Warsaw");
  assert.equal(next, Date.UTC(2026, 0, 15, 8, 0));
  assert.throws(() => timezoneOffsetMinutes("Nowhere/Special", winter));
});

test("crontab parsing and scheduler firing on virtual clock", () => {
  const parsed = parseCrontab(`
# comment
SHELL=/bin/sh
*/10 * * * * /usr/bin/paw --check
@daily /usr/bin/backup
bad line here
@reboot /usr/bin/hello
`);
  assert.equal(parsed.env.SHELL, "/bin/sh");
  assert.equal(parsed.jobs.length, 3);
  assert.equal(parsed.errors.length, 1);
  const clock = new VirtualClock(T0);
  const scheduler = new CronScheduler(clock);
  const fired = [];
  const id = scheduler.add("*/10 * * * *", (e) => fired.push(e.now), { name: "check" });
  scheduler.add("0 0 * * *", () => { throw new Error("boom"); }, { name: "broken" });
  scheduler.start();
  clock.advance(35 * 60000);
  assert.equal(fired.length, 3);
  assert.equal(scheduler.get(id).runs, 3);
  scheduler.setEnabled(id, false);
  clock.advance(30 * 60000);
  assert.equal(fired.length, 3);
  scheduler.stop();
  assert.equal(scheduler.running, false);
});

test("unit name parsing and restart policy matrix", () => {
  assert.deepEqual(splitUnitName("sshd"), {
    base: "sshd", type: "service", name: "sshd.service", instance: null,
  });
  assert.equal(splitUnitName("getty@tty1.service").instance, "tty1");
  assert.throws(() => splitUnitName("x.bogus"));
  assert.equal(shouldRestart("on-failure", { code: 1 }), true);
  assert.equal(shouldRestart("on-failure", { code: 0 }), false);
  assert.equal(shouldRestart("on-success", { code: 0 }), true);
  assert.equal(shouldRestart("on-watchdog", { watchdog: true, signal: "SIGABRT" }), true);
  assert.equal(shouldRestart("on-abnormal", { code: 1 }), false);
  assert.equal(shouldRestart("always", { code: 0 }), true);
  assert.equal(shouldRestart("no", { code: 1 }), false);
});

test("unit file parsing", () => {
  const def = parseUnitFile("paw.service", `
[Unit]
Description=Paw Daemon
After=network.target
Wants=network-online.target
[Service]
ExecStart=/usr/bin/paw --serve
Restart=on-failure
RestartSec=2s
WatchdogSec=30s
Environment=MODE=cloud LEVEL=3
User=osaka
[Install]
WantedBy=multi-user.target
`);
  assert.equal(def.description, "Paw Daemon");
  assert.equal(def.restart, "on-failure");
  assert.equal(def.restartSec, 2000);
  assert.equal(def.watchdogSec, 30000);
  assert.equal(def.environment.MODE, "cloud");
  assert.deepEqual(def.wantedBy, ["multi-user.target"]);
});

function makeUnits() {
  const clock = new VirtualClock(T0);
  const journal = new Journal(clock);
  const units = new UnitManager(clock, { journal });
  units.define({ name: "network.target", allowNoExec: true });
  units.define({ name: "multi-user.target", allowNoExec: true, wants: ["network.target"] });
  units.define({
    name: "db.service", execStart: "/usr/bin/db", after: ["network.target"],
    wantedBy: ["multi-user.target"],
  });
  units.define({
    name: "app.service", execStart: "/usr/bin/app",
    requires: ["db.service"], after: ["db.service"],
    wantedBy: ["multi-user.target"], restart: "on-failure", restartSec: 1000,
  });
  units.enable("db.service");
  units.enable("app.service");
  return { clock, journal, units };
}

test("units dependency transaction order and target boot", () => {
  const { units } = makeUnits();
  const tx = units.transaction("multi-user.target");
  assert.ok(tx.order.indexOf("network.target") < tx.order.indexOf("db.service"));
  assert.ok(tx.order.indexOf("db.service") < tx.order.indexOf("app.service"));
  const boot = units.boot("multi-user.target");
  assert.ok(boot.started.includes("app.service"));
  assert.equal(units.isActive("db.service"), true);
  assert.match(units.status("app.service"), /Active: active/);
  assert.match(units.dependencyTree("app.service").join("\n"), /db\.service/);
  const deps = units.dependencies("app.service", { reverse: true });
  assert.deepEqual(deps.requires, ["db.service"]);
});

test("units restart on failure, watchdog, start limit, reset-failed", () => {
  const { clock, units } = makeUnits();
  units.start("app.service");
  const exit = units.simulateExit("app.service", { code: 1 });
  assert.equal(exit.restarted, true);
  assert.equal(units.get("app.service").state, "failed");
  clock.advance(1000);
  assert.equal(units.isActive("app.service"), true);
  assert.equal(units.get("app.service").restartCount, 1);
  units.define({
    name: "watched.service", execStart: "/bin/w", watchdogSec: 5000, restart: "on-watchdog", restartSec: 100,
  });
  units.start("watched.service");
  clock.advance(4000);
  units.watchdogPing("watched.service");
  clock.advance(4000);
  assert.equal(units.isActive("watched.service"), true);
  clock.advance(1001);
  assert.equal(units.get("watched.service").state, "failed");
  clock.advance(200);
  assert.equal(units.isActive("watched.service"), true);
  units.define({
    name: "flaky.service", execStart: "/bin/f",
    startLimitBurst: 2, startLimitInterval: 60000,
  });
  units.start("flaky.service");
  units.simulateExit("flaky.service", { code: 1 });
  units.start("flaky.service");
  units.simulateExit("flaky.service", { code: 1 });
  assert.throws(() => units.start("flaky.service"), /start limit/);
  units.resetFailed("flaky.service");
  assert.equal(units.get("flaky.service").state, "inactive");
});

test("units conflicts, bindsTo stop propagation, mask, reload, notify", () => {
  const { units } = makeUnits();
  units.define({ name: "a.service", execStart: "/bin/a", conflicts: ["b.service"] });
  units.define({ name: "b.service", execStart: "/bin/b" });
  units.start("b.service");
  units.start("a.service");
  assert.equal(units.isActive("b.service"), false);
  units.define({ name: "child.service", execStart: "/bin/c", bindsTo: ["a.service"] });
  units.start("child.service");
  units.stop("a.service");
  assert.equal(units.isActive("child.service"), false);
  units.mask("b.service");
  assert.equal(units.isEnabled("b.service"), "masked");
  assert.throws(() => units.start("b.service"));
  units.unmask("b.service");
  let reloads = 0;
  units.define({
    name: "reloadable.service", handler: () => ({}),
    reloadHandler: () => { reloads += 1; },
  });
  units.start("reloadable.service");
  units.reload("reloadable.service");
  assert.equal(reloads, 1);
  units.notify("reloadable.service", "STATUS=serving clouds");
  assert.equal(units.get("reloadable.service").statusText, "serving clouds");
  assert.throws(() => units.reload("db.service"));
});

test("socket activation and timer units", () => {
  const { clock, units } = makeUnits();
  units.define({ name: "echo.service", execStart: "/bin/echo" });
  units.define({ name: "echo.socket", listenStream: "127.0.0.1:7777" });
  units.start("echo.socket");
  assert.equal(units.isActive("echo.service"), false);
  const result = units.connectSocket("echo.socket", { remote: "127.0.0.1:5000", data: "hi" });
  assert.equal(result.activated, true);
  assert.equal(units.isActive("echo.service"), true);
  assert.equal(units.acceptConnections("echo.socket").length, 1);
  assert.equal(units.listSockets()[0].socketConnections, 1);
  units.define({ name: "cleanup.service", execStart: "/bin/cleanup" });
  units.define({ name: "cleanup.timer", onBootSec: "10s" });
  units.start("cleanup.timer");
  assert.equal(units.listTimers()[0].nextInMs, 10000);
  clock.advance(10000);
  assert.equal(units.isActive("cleanup.service"), true);
});

test("supervisor backoff restart, fatal, output, signals", () => {
  assert.equal(backoffDelay(0, { baseMs: 100 }), 100);
  assert.equal(backoffDelay(3, { baseMs: 100 }), 800);
  assert.equal(backoffDelay(20, { baseMs: 100, maxMs: 1000 }), 1000);
  const clock = new VirtualClock(T0);
  const supervisor = new ProcessSupervisor(clock);
  let starts = 0;
  supervisor.register("worker", {
    run: (ctx) => { starts += 1; ctx.stdout(`start ${starts}`); },
    maxRestarts: 2, backoffBaseMs: 100,
  });
  supervisor.start("worker");
  assert.equal(supervisor.get("worker").state, "running");
  supervisor.simulateExit("worker", 1);
  assert.equal(supervisor.get("worker").state, "backoff");
  clock.advance(100);
  assert.equal(supervisor.get("worker").state, "running");
  supervisor.simulateExit("worker", 1);
  clock.advance(200);
  assert.equal(starts, 3);
  supervisor.simulateExit("worker", 1);
  assert.equal(supervisor.get("worker").state, "fatal");
  assert.equal(supervisor.output("worker").length, 3);
  supervisor.restart("worker");
  assert.equal(supervisor.get("worker").state, "running");
  supervisor.signal("worker", "SIGHUP");
  assert.equal(supervisor.get("worker").state, "running");
  supervisor.stop("worker");
  assert.equal(supervisor.get("worker").state, "stopped");
  assert.equal(supervisor.stats().processes, 1);
});

test("supervisor health checks and memory limit", () => {
  const clock = new VirtualClock(T0);
  const supervisor = new ProcessSupervisor(clock);
  let healthy = true;
  supervisor.register("api", {
    run: () => {},
    healthCheck: () => healthy,
    healthIntervalMs: 1000,
    healthFailureThreshold: 2,
    memoryLimitBytes: 1024,
    backoffBaseMs: 50,
  });
  supervisor.start("api");
  clock.advance(1000);
  assert.equal(supervisor.get("api").lastHealthOk, true);
  healthy = false;
  clock.advance(2000);
  assert.equal(supervisor.get("api").state, "backoff");
  clock.advance(50);
  assert.equal(supervisor.get("api").state, "running");
  const oom = supervisor.reportUsage("api", { memoryBytes: 4096 });
  assert.equal(oom.ok, false);
  assert.equal(supervisor.get("api").signal, "SIGKILL");
});

test("HealthChecker aggregate status and history", () => {
  const clock = new VirtualClock(T0);
  const health = new HealthChecker(clock);
  health.register("disk", () => true);
  health.register("cache", () => ({ ok: false, detail: "cold" }), { critical: false });
  let result = health.runAll();
  assert.equal(result.status, "degraded");
  assert.equal(result.ok, true);
  health.register("db", () => { throw new Error("down"); });
  result = health.runAll();
  assert.equal(result.status, "unhealthy");
  assert.equal(health.uptimeRatio("disk"), 1);
  assert.ok(health.history("db").length >= 1);
  assert.equal(health.status().ok, false);
});

test("user directory and passwd roundtrip", () => {
  const directory = new UserDirectory();
  directory.addUser({ name: "osaka", groups: ["wheel", "paw"] });
  directory.addUser({ name: "root", uid: 0, home: "/root" });
  assert.equal(directory.getUser("osaka").uid, 1000);
  assert.equal(directory.isInGroup("osaka", "wheel"), true);
  directory.addToGroup("osaka", "audio");
  directory.removeFromGroup("osaka", "paw");
  assert.deepEqual(directory.getUser("osaka").groups.sort(), ["audio", "wheel"]);
  const passwd = directory.toPasswd();
  const other = new UserDirectory();
  assert.equal(other.parsePasswd(passwd), 2);
  assert.equal(other.getUserByUid(0).name, "root");
  directory.setLocked("osaka", true);
  assert.equal(directory.getUser("osaka").locked, true);
  assert.throws(() => directory.addUser({ name: "osaka" }));
});

test("sessions lifecycle, seat activation, idle, inhibitors", () => {
  const clock = new VirtualClock(T0);
  const directory = new UserDirectory();
  directory.addUser({ name: "osaka" });
  directory.addUser({ name: "chiyo" });
  const sessions = new SessionManager(clock, directory, { idleTimeoutMs: 60000 });
  const first = sessions.createSession({ user: "osaka", type: "wayland", tty: "tty1" });
  assert.equal(first.active, true);
  const second = sessions.createSession({ user: "chiyo", type: "tty", tty: "tty2" });
  assert.equal(sessions.getSession(first.id).active, false);
  assert.equal(sessions.getSession(second.id).active, true);
  sessions.activateSession(first.id);
  assert.equal(sessions.userState("osaka"), "active");
  sessions.lockSession(first.id);
  assert.equal(sessions.getSession(first.id).locked, true);
  sessions.unlockSession(first.id);
  clock.advance(61000);
  const idle = sessions.checkIdle();
  assert.ok(idle.includes(first.id));
  sessions.touchSession(first.id);
  assert.equal(sessions.getSession(first.id).idle, false);
  const ssh = sessions.createSession({ user: "osaka", type: "ssh", remoteHost: "cloud" });
  assert.equal(ssh.seat, null);
  const inhibitor = sessions.inhibit({ what: "shutdown:sleep", who: "backup", why: "running", mode: "block" });
  assert.equal(sessions.canPowerAction("poweroff").allowed, false);
  sessions.releaseInhibitor(inhibitor.id);
  assert.equal(sessions.canPowerAction("poweroff").allowed, true);
  sessions.terminateUser("chiyo");
  assert.equal(sessions.userState("chiyo"), "offline");
  assert.equal(sessions.stats().seats, 1);
});

test("bus names, queueing, replacement, validation", () => {
  const clock = new VirtualClock(T0);
  const bus = new MessageBus(clock);
  const a = bus.connect({ label: "a" });
  const b = bus.connect({ label: "b" });
  assert.equal(isValidBusName("org.paw.Service"), true);
  assert.equal(isValidBusName("nodots"), false);
  bus.requestName(a, "org.paw.Echo", { allowReplacement: true });
  const queued = bus.requestName(b, "org.paw.Echo");
  assert.equal(queued.queued, true);
  assert.deepEqual(bus.listQueuedOwners("org.paw.Echo"), [b]);
  bus.releaseName(a, "org.paw.Echo");
  assert.equal(bus.getNameOwner("org.paw.Echo"), b);
  const replaced = bus.requestName(a, "org.paw.Echo", { replaceExisting: true });
  assert.equal(replaced.owner, a);
  assert.ok(bus.listNames().includes("org.freedesktop.DBus"));
  assert.throws(() => bus.requestName(a, "bad"));
  bus.disconnect(b);
  assert.equal(bus.listConnections().some((c) => c.id === b), false);
});

test("bus method calls, properties, introspection, signals, proxy", () => {
  const clock = new VirtualClock(T0);
  const bus = new MessageBus(clock);
  const server = bus.connect({ label: "server" });
  bus.requestName(server, "org.paw.Echo");
  let greeting = "hello";
  bus.exportObject(server, "/org/paw/Echo", {
    "org.paw.Echo": {
      methods: {
        Ping: (text) => [`pong:${text}`],
        Fail: () => { throw new Error("nope"); },
      },
      signals: ["Changed"],
      properties: { Greeting: greeting, Count: 3 },
    },
  });
  const client = bus.connect({ label: "client" });
  const proxy = new BusProxy(bus, client, "org.paw.Echo", "/org/paw/Echo", "org.paw.Echo");
  assert.deepEqual(proxy.call("Ping", "paw"), ["pong:paw"]);
  assert.equal(proxy.getProperty("Greeting"), "hello");
  proxy.setProperty("Greeting", "ohayo");
  assert.equal(proxy.getAllProperties().Greeting, "ohayo");
  assert.match(proxy.introspect(), /org\.paw\.Echo/);
  assert.match(proxy.introspect(), /Ping/);
  assert.throws(() => proxy.call("Missing"), /no method/);
  assert.throws(() => proxy.call("Fail"), /nope/);
  const received = [];
  const off = proxy.onSignal("Changed", (msg) => received.push(msg.args[0]));
  bus.emitSignal(server, {
    path: "/org/paw/Echo", interface: "org.paw.Echo", member: "Changed", args: ["cloud"],
  });
  assert.deepEqual(received, ["cloud"]);
  off();
  const rule = parseMatchRule("type='signal',interface='org.paw.Echo',arg0='cloud'");
  assert.equal(matchRuleMatches(rule, {
    type: "signal", interface: "org.paw.Echo", args: ["cloud"],
  }), true);
  assert.equal(bus.stats().names >= 2, true);
});

test("package version comparison and constraints", () => {
  assert.equal(compareVersions("1.0", "1.0"), 0);
  assert.ok(compareVersions("1.10", "1.9") > 0);
  assert.ok(compareVersions("1:0.1", "9.9") > 0);
  assert.ok(compareVersions("1.0~beta", "1.0") < 0);
  assert.ok(compareVersions("1.0-2", "1.0-10") < 0);
  assert.equal(satisfiesConstraint("2.5", ">= 2.0"), true);
  assert.equal(satisfiesConstraint("2.5", "<< 2.0"), false);
  assert.equal(satisfiesConstraint("2.5", "*"), true);
});

function makePackages() {
  const clock = new VirtualClock(T0);
  const repo = new PackageRepository("main");
  repo.addPackage({ name: "libc", version: "2.36", files: ["/lib/libc.so"] });
  repo.addPackage({ name: "libc", version: "2.38", files: ["/lib/libc.so"] });
  repo.addPackage({
    name: "paw-daemon", version: "1.2", depends: ["libc (>= 2.30)"],
    description: "cloud daemon", files: ["/usr/bin/paw-daemon"],
  });
  repo.addPackage({
    name: "paw-ui", version: "3.0", depends: ["paw-daemon", "libc"],
    description: "cute interface",
  });
  repo.addPackage({ name: "old-lib", version: "1.0", conflicts: ["libc"] });
  repo.addPackage({ name: "mail-agent", version: "1.0", provides: ["mail-transport"] });
  repo.addPackage({ name: "needs-mail", version: "1.0", depends: ["mail-transport"] });
  const service = new PackageService(clock);
  service.addRepository(repo);
  return { clock, repo, service };
}

test("packages resolve, install order, provides, conflicts", () => {
  const { service } = makePackages();
  const plan = service.resolveInstall(["paw-ui"]);
  assert.deepEqual(plan.map((p) => p.name), ["libc", "paw-daemon", "paw-ui"]);
  assert.equal(plan[0].version, "2.38");
  const tx = service.install(["paw-ui"]);
  assert.equal(tx.packages.length, 3);
  assert.equal(service.isInstalled("libc", ">= 2.30"), true);
  assert.equal(service.installed("paw-ui").manual, true);
  assert.equal(service.installed("libc").manual, false);
  assert.equal(service.fileOwner("/usr/bin/paw-daemon"), "paw-daemon");
  assert.deepEqual(service.reverseDependencies("libc").sort(), ["paw-daemon", "paw-ui"]);
  assert.throws(() => service.install(["old-lib"]), /conflicts/);
  service.install(["needs-mail"]);
  assert.equal(service.isInstalled("mail-transport"), true);
  assert.equal(service.search("cute")[0].name, "paw-ui");
});

test("packages remove protection, cascade, hold, upgrade, autoremove", () => {
  const { repo, service } = makePackages();
  service.install(["paw-ui"]);
  assert.throws(() => service.remove(["libc"]), /blocked/);
  repo.addPackage({ name: "paw-ui", version: "3.1", depends: ["paw-daemon", "libc"] });
  assert.deepEqual(service.upgrade(), [{ name: "paw-ui", from: "3.0", to: "3.1" }]);
  service.hold("paw-ui");
  assert.equal(service.upgrade().length, 0);
  service.unhold("paw-ui");
  service.applyUpgrades();
  assert.equal(service.installed("paw-ui").version, "3.1");
  service.remove(["paw-ui"]);
  assert.deepEqual(service.autoremoveCandidates().sort(), ["libc", "paw-daemon"]);
  service.autoremove();
  assert.equal(service.installed().length, 0);
  service.install(["paw-daemon"]);
  const tx = service.remove(["libc"], { cascade: true });
  assert.equal(tx.packages.length, 2);
  assert.equal(service.stats().transactions >= 4, true);
});

test("calendar expressions and timer service", () => {
  const daily = new CalendarExpression("daily");
  assert.equal(daily.next(T0 + 3600000), Date.UTC(2026, 0, 6));
  const work = new CalendarExpression("Mon..Fri *-*-* 09:30:00");
  assert.equal(work.next(Date.UTC(2026, 0, 10, 10)), Date.UTC(2026, 0, 12, 9, 30));
  const monthly = new CalendarExpression("*-*-01 00:00:00");
  assert.equal(monthly.next(Date.UTC(2026, 0, 15)), Date.UTC(2026, 1, 1));
  assert.equal(CalendarExpression.isValid("nonsense"), false);
  const analysis = analyzeCalendar("hourly", T0, 3);
  assert.equal(analysis.runs.length, 3);
  const clock = new VirtualClock(T0);
  const timers = new TimerService(clock);
  let fired = 0;
  timers.define("backup", { onCalendar: "*-*-* 02:00:00", handler: () => { fired += 1; } });
  timers.define("heartbeat", {
    onUnitActiveSec: "10s", handler: () => { fired += 10; },
  });
  timers.start("backup");
  timers.start("heartbeat");
  timers.triggerNow("heartbeat");
  assert.equal(fired, 10);
  clock.advance(2 * 3600000);
  assert.ok(fired >= 11);
  assert.equal(timers.get("backup").runs, 1);
  assert.ok(timers.nextRuns("backup", 2).length === 2);
  assert.equal(timers.stats().timers, 2);
});

test("service manager boot, units, cron, sessions, packages, shutdown", () => {
  const manager = createServiceManager({ startMs: T0, hostname: "paw-box" });
  manager.addUser({ name: "osaka", groups: ["wheel"] });
  manager.defineService({
    name: "cloud.service", execStart: "/usr/bin/cloud",
    after: ["network.target"], wantedBy: ["multi-user.target"],
  });
  manager.enableUnit("cloud.service");
  const boot = manager.boot();
  assert.equal(manager.state, "running");
  assert.ok(boot.started.includes("cloud.service"));
  assert.ok(boot.started.includes("dbus.service"));
  const session = manager.createSession({ user: "osaka", type: "wayland" });
  assert.equal(session.active, true);
  let cronFired = 0;
  manager.addCronJob("*/5 * * * *", () => { cronFired += 1; }, { name: "tick" });
  manager.advanceTime(16 * 60000);
  assert.equal(cronFired, 3);
  manager.addPackageRepository("main", [
    { name: "sata-andagi", version: "1.0", description: "snack" },
  ]);
  manager.installPackages(["sata-andagi"]);
  assert.equal(manager.packages.isInstalled("sata-andagi"), true);
  const proxy = manager.busProxy(
    "org.freedesktop.systemd1", "/org/freedesktop/systemd1",
    "org.freedesktop.systemd1.Manager",
  );
  assert.equal(proxy.getProperty("Version"), "templeos-paw-4");
  assert.ok(proxy.call("ListUnits")[0].length > 5);
  const health = manager.runHealthChecks();
  assert.equal(health.ok, true);
  const status = manager.systemStatus();
  assert.equal(status.hostname, "paw-box");
  assert.ok(status.units.active > 0);
  assert.match(manager.statusText(), /State: running/);
  assert.ok(manager.queryJournal({ contains: "boot complete" }).length >= 1);
  const snapshot = manager.snapshot();
  assert.equal(snapshot.state, "running");
  const shutdown = manager.shutdown();
  assert.equal(manager.state, "offline");
  assert.ok(shutdown.stopped.length > 0);
});

test("service manager degraded state, inhibitor blocks shutdown, reboot", () => {
  const manager = new ServiceManager({ startMs: T0 });
  manager.boot();
  manager.defineService({ name: "fragile.service", execStart: "/bin/fragile" });
  manager.startUnit("fragile.service");
  manager.units.simulateExit("fragile.service", { code: 1 });
  manager.advanceTime(0);
  assert.equal(manager.state, "degraded");
  assert.equal(manager.failedUnits().length, 1);
  manager.resetFailed();
  assert.equal(manager.state, "running");
  const inhibitor = manager.sessions.inhibit({
    what: "shutdown", who: "backup", why: "copying clouds", mode: "block",
  });
  assert.throws(() => manager.shutdown(), /inhibited/);
  manager.sessions.releaseInhibitor(inhibitor.id);
  const reboot = manager.reboot();
  assert.equal(manager.state, "running");
  assert.ok(reboot.started.length > 0);
  manager.setHostname("cloud-paw");
  assert.equal(manager.hostname, "cloud-paw");
  assert.throws(() => manager.setHostname("bad name!"));
  manager.shutdown();
});
