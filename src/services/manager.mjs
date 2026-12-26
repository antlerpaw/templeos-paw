import { VirtualClock, formatDuration } from "./clock.mjs";
import { ConfigStore } from "./config.mjs";
import { Journal, LogForwarder } from "./journal.mjs";
import { CronScheduler } from "./cron.mjs";
import { UnitManager, normalizeUnitName } from "./units.mjs";
import { ProcessSupervisor, HealthChecker } from "./supervisor.mjs";
import { UserDirectory, SessionManager } from "./sessions.mjs";
import { MessageBus, BusProxy } from "./bus.mjs";
import { PackageRepository, PackageService } from "./packages.mjs";
import { TimerService } from "./timers.mjs";
export class ServiceManagerError extends Error {
  constructor(message, code = "ESERVICEMANAGER") {
    super(message);
    this.name = "ServiceManagerError";
    this.code = code;
  }
}
export class ServiceManager {
  #clock;
  #bootedAt = null;
  #state = "initializing";
  #forwarders = [];
  constructor(options = {}) {
    this.#clock = options.clock ?? new VirtualClock(options.startMs ?? 0);
    this.config = new ConfigStore(options.config ?? {});
    this.journal = new Journal(this.#clock, {
      maxEntries: this.config.get("journal.maxEntries", 10000),
      maxBytes: this.config.get("journal.maxBytes", 8 * 1024 * 1024),
      minLevel: this.config.get("journal.minLevel", "debug"),
      bootId: options.bootId ?? "boot-1",
    });
    this.units = new UnitManager(this.#clock, { journal: this.journal });
    this.supervisor = new ProcessSupervisor(this.#clock, { journal: this.journal });
    this.cron = new CronScheduler(this.#clock, {
      offsetMinutes: this.config.get("time.offsetMinutes", 0),
    });
    this.directory = new UserDirectory();
    this.sessions = new SessionManager(this.#clock, this.directory, { journal: this.journal });
    this.bus = new MessageBus(this.#clock, { journal: this.journal });
    this.packages = new PackageService(this.#clock, { journal: this.journal });
    this.timers = new TimerService(this.#clock, { journal: this.journal });
    this.health = new HealthChecker(this.#clock);
    this.hostname = options.hostname ?? "templeos-paw";
    this.machineId = options.machineId ?? "paw-machine-0001";
    this.#registerBuiltinUnits();
    this.#registerHealthChecks();
    this.#registerBusObjects();
  }
  get clock() {
    return this.#clock;
  }
  get state() {
    return this.#state;
  }
  get bootedAt() {
    return this.#bootedAt;
  }
  uptimeMs() {
    return this.#bootedAt === null ? 0 : this.#clock.now() - this.#bootedAt;
  }
  #registerBuiltinUnits() {
    const targets = [
      ["sysinit.target", "System Initialization"],
      ["basic.target", "Basic System"],
      ["sockets.target", "Socket Units"],
      ["timers.target", "Timer Units"],
      ["multi-user.target", "Multi-User System"],
      ["graphical.target", "Graphical Interface"],
      ["rescue.target", "Rescue Mode"],
      ["emergency.target", "Emergency Mode"],
      ["shutdown.target", "Shutdown"],
      ["network.target", "Network"],
      ["network-online.target", "Network is Online"],
      ["local-fs.target", "Local File Systems"],
      ["remote-fs.target", "Remote File Systems"],
    ];
    for (const [name, description] of targets) {
      this.units.define({ name, description, allowNoExec: true });
    }
    this.units.define({
      name: "journald.service",
      description: "Journal Service",
      execStart: "/usr/lib/systemd/systemd-journald",
      after: ["sysinit.target"],
      wantedBy: ["sysinit.target"],
      restart: "always",
    });
    this.units.define({
      name: "dbus.service",
      description: "D-Bus System Message Bus",
      execStart: "/usr/bin/dbus-daemon --system",
      after: ["basic.target"],
      wantedBy: ["basic.target"],
      restart: "on-failure",
    });
    this.units.define({
      name: "cron.service",
      description: "Regular background program processing daemon",
      execStart: "/usr/sbin/cron",
      after: ["basic.target"],
      wantedBy: ["multi-user.target"],
      restart: "on-failure",
    });
    this.units.define({
      name: "logind.service",
      description: "User Login Management",
      execStart: "/usr/lib/systemd/systemd-logind",
      after: ["basic.target", "dbus.service"],
      wants: ["dbus.service"],
      wantedBy: ["multi-user.target"],
      restart: "always",
    });
    for (const unit of ["journald.service", "dbus.service", "cron.service", "logind.service"]) {
      this.units.enable(unit);
    }
    this.units.setDefaultTarget("multi-user.target");
  }
  #registerHealthChecks() {
    this.health.register("journal", () => {
      const result = this.journal.verify();
      return { ok: result.ok, detail: result.problems.join(", ") || null };
    });
    this.health.register("units", () => {
      const failed = this.units.failedUnits();
      return { ok: failed.length === 0, detail: failed.map((u) => u.name).join(", ") || null };
    }, { critical: false });
    this.health.register("bus", () => this.bus.nameHasOwner("org.freedesktop.DBus"));
    this.health.register("clock", () => Number.isFinite(this.#clock.now()));
  }
  #registerBusObjects() {
    const connection = this.bus.connect({ label: "service-manager", pid: 1, uid: 0 });
    this.bus.requestName(connection, "org.freedesktop.systemd1");
    this.bus.exportObject(connection, "/org/freedesktop/systemd1", {
      "org.freedesktop.systemd1.Manager": {
        methods: {
          ListUnits: () => [this.units.list()],
          StartUnit: (name) => [this.startUnit(name)],
          StopUnit: (name) => [this.stopUnit(name)],
          RestartUnit: (name) => [this.restartUnit(name)],
          GetUnit: (name) => [this.units.get(name)],
          Reload: () => [this.reload()],
          GetDefaultTarget: () => [this.units.defaultTarget],
        },
        signals: ["UnitNew", "UnitRemoved", "JobRemoved", "Reloading"],
        properties: {
          Version: "templeos-paw-4",
          Architecture: "paw64",
          DefaultTarget: this.units.defaultTarget,
        },
      },
    });
    this.bus.exportObject(connection, "/org/freedesktop/hostname1", {
      "org.freedesktop.hostname1": {
        methods: {
          SetHostname: (name) => [this.setHostname(name)],
        },
        signals: [],
        properties: {
          Hostname: this.hostname,
          MachineID: this.machineId,
          KernelName: "TempleOS-paw",
        },
      },
    });
    this.managerConnection = connection;
  }
  setHostname(name) {
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(name)) {
      throw new ServiceManagerError(`bad hostname: ${name}`, "EINVAL");
    }
    const previous = this.hostname;
    this.hostname = name;
    this.journal.info(`hostname changed from ${previous} to ${name}`, { UNIT: "hostnamed.service" });
    return name;
  }
  boot(target = null) {
    if (this.#state === "running") {
      throw new ServiceManagerError("system already booted", "EBUSY");
    }
    this.#state = "starting";
    this.#bootedAt = this.#clock.now();
    this.journal.notice(`TempleOS-paw booting on ${this.hostname}`, { UNIT: "systemd" });
    if (!this.directory.getUser("root")) {
      this.directory.addUser({ name: "root", uid: 0, gid: 0, home: "/root", shell: "/bin/bash" });
    }
    const result = this.units.boot(target);
    this.cron.start();
    this.timers.startAll();
    this.#state = "running";
    this.journal.notice(
      `boot complete: ${result.started.length} units started in ${formatDuration(this.uptimeMs())}`,
      { UNIT: "systemd" },
    );
    return { target: result.root, started: result.started, state: this.#state };
  }
  shutdown() {
    if (this.#state !== "running" && this.#state !== "degraded") {
      throw new ServiceManagerError("system is not running", "EINVAL");
    }
    const check = this.sessions.canPowerAction("poweroff");
    if (!check.allowed) {
      throw new ServiceManagerError(
        `shutdown inhibited by ${check.blockers.join(", ")}`, "EPERM",
      );
    }
    this.#state = "stopping";
    this.journal.notice("shutting down", { UNIT: "systemd" });
    this.cron.stop();
    this.supervisor.stopAll();
    const stopped = this.units.shutdown();
    for (const forwarder of this.#forwarders) forwarder.close();
    this.#forwarders = [];
    this.#state = "offline";
    return { stopped, state: this.#state };
  }
  reboot() {
    const uptime = this.uptimeMs();
    this.shutdown();
    this.#state = "initializing";
    const result = this.boot();
    return { previousUptimeMs: uptime, ...result };
  }
  defineService(spec = {}) {
    const summary = this.units.define(spec);
    const name = summary.name;
    if (spec.supervise && spec.handler) {
      this.supervisor.register(name.replace(/\.service$/, ""), {
        run: spec.handler,
        autorestart: spec.autorestart ?? true,
        healthCheck: spec.healthCheck ?? null,
      });
    }
    return summary;
  }
  startUnit(name) {
    const result = this.units.start(name);
    this.#refreshState();
    return result;
  }
  stopUnit(name) {
    const result = this.units.stop(name);
    this.#refreshState();
    return result;
  }
  restartUnit(name) {
    const result = this.units.restart(name);
    this.#refreshState();
    return result;
  }
  reloadUnit(name) {
    return this.units.reload(name);
  }
  enableUnit(name) {
    return this.units.enable(name);
  }
  disableUnit(name) {
    return this.units.disable(name);
  }
  maskUnit(name) {
    return this.units.mask(name);
  }
  unitStatus(name = null) {
    return this.units.status(name);
  }
  listUnits(filter = {}) {
    return this.units.list(filter);
  }
  failedUnits() {
    return this.units.failedUnits();
  }
  resetFailed(name = null) {
    const result = this.units.resetFailed(name);
    this.#refreshState();
    return result;
  }
  #refreshState() {
    if (this.#state !== "running" && this.#state !== "degraded") return;
    this.#state = this.units.failedUnits().length ? "degraded" : "running";
  }
  reload() {
    this.journal.info("manager configuration reloaded", { UNIT: "systemd" });
    return { reloadedAt: this.#clock.now(), units: this.units.list().length };
  }
  addCronJob(expression, handler, options = {}) {
    return this.cron.add(expression, handler, options);
  }
  addTimer(name, spec = {}) {
    const summary = this.timers.define(name, spec);
    if (spec.start !== false && this.#state === "running") this.timers.start(name);
    return summary;
  }
  addLogForwarder(destination, options = {}) {
    const forwarder = new LogForwarder(this.journal, destination, options);
    this.#forwarders.push(forwarder);
    return forwarder;
  }
  log(level, message, fields = {}) {
    return this.journal.log(level, message, fields);
  }
  queryJournal(filter = {}) {
    return this.journal.query(filter);
  }
  createSession(spec = {}) {
    return this.sessions.createSession(spec);
  }
  addUser(spec = {}) {
    return this.directory.addUser(spec);
  }
  addPackageRepository(name, packages = []) {
    const repo = new PackageRepository(name);
    for (const pkg of packages) repo.addPackage(pkg);
    this.packages.addRepository(repo);
    return repo;
  }
  installPackages(names) {
    return this.packages.install(names);
  }
  removePackages(names, options = {}) {
    return this.packages.remove(names, options);
  }
  busProxy(destination, path, iface, label = "client") {
    const connection = this.bus.connect({ label });
    return new BusProxy(this.bus, connection, destination, path, iface);
  }
  advanceTime(deltaMs) {
    const fired = this.#clock.advance(deltaMs);
    this.sessions.checkIdle();
    this.#refreshState();
    return { now: this.#clock.now(), fired: fired.length, state: this.#state };
  }
  runHealthChecks() {
    const result = this.health.runAll();
    if (!result.ok && this.#state === "running") this.#state = "degraded";
    return result;
  }
  systemStatus() {
    return {
      hostname: this.hostname,
      machineId: this.machineId,
      state: this.#state,
      bootedAt: this.#bootedAt,
      uptimeMs: this.uptimeMs(),
      uptime: formatDuration(this.uptimeMs()),
      now: this.#clock.now(),
      units: {
        total: this.units.list().length,
        active: this.units.list({ state: "active" }).length,
        failed: this.units.failedUnits().length,
      },
      journal: this.journal.stats(),
      cron: this.cron.list(),
      timers: this.timers.stats(),
      sessions: this.sessions.stats(),
      bus: this.bus.stats(),
      packages: this.packages.stats(),
      supervisor: this.supervisor.stats(),
      health: this.health.status(),
    };
  }
  statusText() {
    const status = this.systemStatus();
    const lines = [
      `${status.hostname} - TempleOS-paw`,
      `   State: ${status.state}`,
      `   Uptime: ${status.uptime}`,
      `   Units: ${status.units.active} active, ${status.units.failed} failed, ${status.units.total} total`,
      `   Journal: ${status.journal.entries} entries, ${status.journal.archives} archives`,
      `   Sessions: ${status.sessions.sessions} (${status.sessions.usersOnline} users)`,
      `   Packages: ${status.packages.installed} installed`,
    ];
    return lines.join("\n");
  }
  snapshot() {
    return {
      hostname: this.hostname,
      state: this.#state,
      now: this.#clock.now(),
      units: this.units.list(),
      config: this.config.snapshot(),
      journalTail: this.journal.tail(20),
      sessions: this.sessions.listSessions(),
      packages: this.packages.installed(),
    };
  }
}
export function createServiceManager(options = {}) {
  return new ServiceManager(options);
}
export { normalizeUnitName };
