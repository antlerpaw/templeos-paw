// TempleOS-paw kernel: wires VFS, scheduler, allocator, IPC and permissions
// into one bootable machine with a syscall table, per-process fd tables,
// generator-based user tasks, dmesg, panic and whole-OS snapshot/restore.
import { kerr, assertInteger, assertNonEmptyString, syscallResult } from "./errors.mjs";
import { VFS, normalizePath, joinPath } from "./vfs.mjs";
import { Scheduler } from "./scheduler.mjs";
import { Allocator } from "./allocator.mjs";
import { IPCManager, signalName } from "./ipc.mjs";
import { PermissionManager, formatMode } from "./permissions.mjs";
import { createSnapshot, parseSnapshot, verifySnapshot, diffSnapshots } from "./snapshot.mjs";
import { toBytes, bytesToString } from "./checksum.mjs";
export const KERNEL_VERSION = "0.3.0-paw";
const STDIN = 0, STDOUT = 1, STDERR = 2;
export class Kernel {
  constructor(opts = {}) {
    this.hostname = opts.hostname ?? "templeos-paw";
    this.memoryBytes = opts.memoryBytes ?? 16 * 1024 * 1024;
    this.booted = false;
    this.panicked = null;
    this.dmesgLog = [];
    this.programs = new Map(); // name -> generator function(ctx)
    this.tasks = new Map();    // pid -> {iterator, done, result}
    this.fdTables = new Map(); // pid -> Map(fd -> descriptor)
    this.processMeta = new Map(); // pid -> {uid, gid, cwd, umask, env}
    this.mounts = [{ path: "/", type: "pawfs", options: "rw" }];
    this.bootCount = 0;
    this._initSubsystems(opts);
  }
  _initSubsystems(opts = {}) {
    this.permissions = opts.permissions ?? new PermissionManager();
    this.vfs = opts.vfs ?? new VFS({
      quotaBytes: opts.quotaBytes ?? 64 * 1024 * 1024,
      permissions: this.permissions,
    });
    this.scheduler = opts.scheduler ?? new Scheduler({ baseQuantum: opts.baseQuantum ?? 4 });
    this.allocator = opts.allocator ?? new Allocator(this.memoryBytes, { strategy: opts.allocStrategy ?? "best-fit" });
    this.ipc = opts.ipc ?? new IPCManager();
  }
  log(level, message) {
    const entry = { tick: this.scheduler?.tickCount ?? 0, level, message };
    this.dmesgLog.push(entry);
    if (this.dmesgLog.length > 2048) this.dmesgLog.splice(0, this.dmesgLog.length - 2048);
    return entry;
  }
  dmesg(tail = 50) { return this.dmesgLog.slice(-tail); }
  boot() {
    if (this.booted) throw kerr("EBUSY", "kernel already booted");
    this.bootCount++;
    this.log("info", `TempleOS-paw ${KERNEL_VERSION} booting on ${this.hostname}`);
    this.log("info", `memory: ${this.memoryBytes} bytes, strategy ${this.allocator.strategy}`);
    if (!this.permissions.usersByName.has("guest")) {
      this.permissions.createUser("guest", { groups: ["users"], password: "guest" });
    }
    if (!this.permissions.usersByName.has("osaka")) {
      this.permissions.createUser("osaka", { groups: ["users", "wheel"], password: "sata-andagi" });
    }
    this._seedFilesystem();
    const fsck = this.vfs.fsck();
    this.log(fsck.ok ? "info" : "warn", `pawfs fsck: ${fsck.ok ? "clean" : fsck.problems.join("; ")} (${fsck.inodes} inodes, ${fsck.bytes} bytes)`);
    this._ensureProcessMeta(1, 0);
    this.ipc.signals.register(1);
    this.booted = true;
    this.panicked = null;
    this.log("info", "init started (pid 1), reaching multi-user target");
    return { hostname: this.hostname, version: KERNEL_VERSION, bootCount: this.bootCount, fsck };
  }
  _seedFilesystem() {
    const dirs = ["/bin", "/etc", "/home", "/home/guest", "/home/osaka", "/root", "/tmp", "/var", "/var/log", "/dev", "/proc"];
    for (const dir of dirs) if (!this.vfs.exists(dir)) this.vfs.mkdir(dir, { mode: dir === "/root" ? 0o700 : dir === "/tmp" ? 0o1777 : 0o755 });
    const files = {
      "/etc/hostname": `${this.hostname}\n`,
      "/etc/motd": "welcome to TempleOS-paw ~ sata andagi for everyone (´꒳`)\n",
      "/etc/passwd": "root:x:0:0:root:/root:/bin/pawsh\nguest:x:1000:1000:guest:/home/guest:/bin/pawsh\n",
      "/etc/os-release": `NAME="TempleOS-paw"\nVERSION="${KERNEL_VERSION}"\nID=templeos-paw\n`,
      "/bin/pawsh": "#!/bin/pawlang\n# paw shell placeholder binary\n",
      "/home/osaka/notes.txt": "sata andagi cloud clock... the clouds taste sweet today\n",
    };
    for (const [path, content] of Object.entries(files)) {
      if (!this.vfs.exists(path)) this.vfs.writeFile(path, content);
    }
    if (!this.vfs.lexists("/etc/motd-link")) this.vfs.symlink("/etc/motd", "/etc/motd-link");
    this.vfs.checkpoint();
  }
  shutdown(reason = "poweroff") {
    this._requireBooted();
    for (const pid of [...this.tasks.keys()]) {
      if (pid !== 1) this._teardownProcess(pid);
    }
    this.vfs.checkpoint();
    this.booted = false;
    this.log("info", `shutdown: ${reason}`);
    return { shutdown: true, reason, journal: this.vfs.journalStats() };
  }
  panic(message) {
    this.panicked = { message, tick: this.scheduler.tickCount };
    this.booted = false;
    this.log("panic", message);
    return this.panicked;
  }
  _requireBooted() {
    if (this.panicked) throw kerr("EIO", `kernel panicked: ${this.panicked.message}`);
    if (!this.booted) throw kerr("EINVAL", "kernel not booted");
  }
  _ensureProcessMeta(pid, uid = 0, cwd = "/") {
    if (!this.processMeta.has(pid)) {
      const user = this.permissions.resolveUser(uid);
      this.processMeta.set(pid, {
        uid, gid: user.primaryGid, cwd, umask: 0o022,
        env: { HOME: user.home, USER: user.name, PATH: "/bin", HOSTNAME: this.hostname },
      });
    }
    if (!this.fdTables.has(pid)) {
      const table = new Map();
      table.set(STDIN, { kind: "stdin", buffer: [] });
      table.set(STDOUT, { kind: "stdout", buffer: [] });
      table.set(STDERR, { kind: "stderr", buffer: [] });
      this.fdTables.set(pid, table);
    }
    return this.processMeta.get(pid);
  }
  _meta(pid) {
    const meta = this.processMeta.get(pid);
    if (!meta) throw kerr("ESRCH", `pid ${pid} has no kernel metadata`);
    return meta;
  }
  _allocFd(pid) {
    const table = this.fdTables.get(pid);
    let fd = 3;
    while (table.has(fd)) fd++;
    if (fd > 1024) throw kerr("EMFILE", `pid ${pid} fd table full`);
    return fd;
  }
  _fd(pid, fd) {
    const desc = this.fdTables.get(pid)?.get(fd);
    if (!desc) throw kerr("EBADF", `pid ${pid} fd ${fd}`);
    return desc;
  }
  registerProgram(name, generatorFn) {
    assertNonEmptyString(name, "program name", 64);
    if (typeof generatorFn !== "function") throw kerr("EINVAL", "program must be a generator function");
    this.programs.set(name, generatorFn);
    return name;
  }
  // Spawn a process. If `program` names a registered generator, the task is
  // stepped cooperatively by runTicks(); otherwise it is a plain PCB that
  // consumes CPU until it exits or is killed.
  spawn(name, opts = {}) {
    this._requireBooted();
    const uid = opts.uid ?? 0;
    const user = this.permissions.resolveUser(uid);
    if (user.disabled) throw kerr("EACCES", `user ${user.name} disabled`);
    const pcb = this.scheduler.spawn(name, {
      priority: opts.priority ?? 0, parentPid: opts.parentPid ?? 1,
      ownerUid: uid, cwd: opts.cwd ?? user.home, args: opts.args ?? [],
    });
    this._ensureProcessMeta(pcb.pid, uid, opts.cwd ?? user.home);
    this.ipc.signals.register(pcb.pid);
    if (opts.program !== undefined) {
      const fn = typeof opts.program === "function" ? opts.program : this.programs.get(opts.program);
      if (!fn) throw kerr("ENOENT", `program ${opts.program}`);
      const ctx = this._taskContext(pcb.pid);
      this.tasks.set(pcb.pid, { iterator: fn(ctx), done: false, result: undefined, waiting: null });
    }
    this.log("info", `spawn pid=${pcb.pid} name=${name} uid=${uid}`);
    return pcb;
  }
  _taskContext(pid) {
    return {
      pid,
      syscall: (name, args = {}) => ({ syscall: name, args }),
      sleep: (ticks) => ({ syscall: "sleep", args: { ticks } }),
      yieldNow: () => ({ syscall: "yield", args: {} }),
    };
  }
  _teardownProcess(pid) {
    const table = this.fdTables.get(pid);
    if (table) {
      for (const desc of table.values()) {
        if (desc.kind === "file") { try { this.vfs.closeHandle(desc.handle); } catch { /* already closed */ } }
        if (desc.kind === "pipe-read") { try { this.ipc.getPipe(desc.pipeId).closeReader(); } catch { /* gone */ } }
        if (desc.kind === "pipe-write") { try { this.ipc.getPipe(desc.pipeId).closeWriter(); } catch { /* gone */ } }
      }
    }
    this.fdTables.delete(pid);
    this.processMeta.delete(pid);
    this.tasks.delete(pid);
    this.vfs.closeHandlesForPid(pid);
    const freed = this.allocator.freeByOwner(pid);
    this.ipc.signals.unregister(pid);
    return freed;
  }
  exitProcess(pid, exitCode = 0, signal = null) {
    const view = this.scheduler.exit(pid, exitCode, signal);
    this._teardownProcess(pid);
    this.log("info", `exit pid=${pid} code=${exitCode}${signal ? ` signal=${signal}` : ""}`);
    return view;
  }
  // --- syscall layer ---------------------------------------------------------
  syscall(pid, name, args = {}) {
    this._requireBooted();
    const handler = this._syscalls()[name];
    if (!handler) throw kerr("ENOSYS", `syscall ${name}`);
    return handler(pid, args);
  }
  syscallSafe(pid, name, args = {}) {
    return syscallResult(() => this.syscall(pid, name, args));
  }
  _syscalls() {
    return {
      getpid: (pid) => pid,
      getuid: (pid) => this._meta(pid).uid,
      whoami: (pid) => this.permissions.getUser(this._meta(pid).uid).name,
      uptime: () => this.scheduler.tickCount,
      hostname: () => this.hostname,
      uname: () => ({ sysname: "TempleOS-paw", release: KERNEL_VERSION, hostname: this.hostname, machine: "paw64" }),
      cwd: (pid) => this._meta(pid).cwd,
      chdir: (pid, { path }) => {
        const meta = this._meta(pid);
        const target = normalizePath(path, meta.cwd);
        if (!this.vfs.isDirectory(target)) throw kerr("ENOTDIR", target);
        this.permissions.requireAccess(meta.uid, this.vfs.stat(target), "execute", target);
        meta.cwd = target;
        return target;
      },
      getenv: (pid, { key }) => this._meta(pid).env[key] ?? null,
      setenv: (pid, { key, value }) => { this._meta(pid).env[key] = String(value); return value; },
      umask: (pid, { mask }) => {
        const meta = this._meta(pid);
        const old = meta.umask;
        if (mask !== undefined) meta.umask = mask & 0o777;
        return old;
      },
      open: (pid, { path, flags = "r" }) => {
        const meta = this._meta(pid);
        const handle = this.vfs.open(path, flags, { cwd: meta.cwd, user: meta.uid, pid, ownerUid: meta.uid, groupGid: meta.gid, mode: 0o666 & ~meta.umask });
        const fd = this._allocFd(pid);
        this.fdTables.get(pid).set(fd, { kind: "file", handle, path: normalizePath(path, meta.cwd) });
        return fd;
      },
      read: (pid, { fd, length = 4096 }) => {
        const desc = this._fd(pid, fd);
        if (desc.kind === "file") return this.vfs.readHandle(desc.handle, length);
        if (desc.kind === "pipe-read") return this.ipc.getPipe(desc.pipeId).read(length);
        if (desc.kind === "stdin") return { data: new Uint8Array(0), eof: true, wouldBlock: false };
        throw kerr("EBADF", `fd ${fd} not readable`);
      },
      write: (pid, { fd, data }) => {
        const desc = this._fd(pid, fd);
        const bytes = toBytes(data);
        if (desc.kind === "file") return this.vfs.writeHandle(desc.handle, bytes);
        if (desc.kind === "pipe-write") return this.ipc.getPipe(desc.pipeId).write(bytes);
        if (desc.kind === "stdout" || desc.kind === "stderr") {
          desc.buffer.push(bytesToString(bytes));
          return bytes.length;
        }
        throw kerr("EBADF", `fd ${fd} not writable`);
      },
      close: (pid, { fd }) => {
        const desc = this._fd(pid, fd);
        if (fd <= STDERR) throw kerr("EBADF", "cannot close standard streams");
        if (desc.kind === "file") this.vfs.closeHandle(desc.handle);
        if (desc.kind === "pipe-read") this.ipc.getPipe(desc.pipeId).closeReader();
        if (desc.kind === "pipe-write") this.ipc.getPipe(desc.pipeId).closeWriter();
        this.fdTables.get(pid).delete(fd);
        return true;
      },
      lseek: (pid, { fd, offset, whence = "set" }) => {
        const desc = this._fd(pid, fd);
        if (desc.kind !== "file") throw kerr("ESPIPE", `fd ${fd}`);
        return this.vfs.seekHandle(desc.handle, offset, whence);
      },
      dup: (pid, { fd }) => {
        const desc = this._fd(pid, fd);
        const newFd = this._allocFd(pid);
        if (desc.kind === "pipe-read") this.ipc.getPipe(desc.pipeId).addReader();
        if (desc.kind === "pipe-write") this.ipc.getPipe(desc.pipeId).addWriter();
        this.fdTables.get(pid).set(newFd, { ...desc });
        return newFd;
      },
      stat: (pid, { path }) => this.vfs.stat(path, { cwd: this._meta(pid).cwd }),
      lstat: (pid, { path }) => this.vfs.lstat(path, { cwd: this._meta(pid).cwd }),
      readdir: (pid, { path = "." }) => this.vfs.readdir(path, { cwd: this._meta(pid).cwd, user: this._meta(pid).uid }),
      mkdir: (pid, { path, mode = 0o777 }) => {
        const meta = this._meta(pid);
        return this.vfs.mkdir(path, { cwd: meta.cwd, user: meta.uid, ownerUid: meta.uid, groupGid: meta.gid, mode: mode & ~meta.umask });
      },
      rmdir: (pid, { path }) => this.vfs.rmdir(path, { cwd: this._meta(pid).cwd, user: this._meta(pid).uid }),
      unlink: (pid, { path }) => this.vfs.unlink(path, { cwd: this._meta(pid).cwd, user: this._meta(pid).uid }),
      rename: (pid, { from, to }) => this.vfs.rename(from, to, { cwd: this._meta(pid).cwd }),
      symlink: (pid, { target, path }) => this.vfs.symlink(target, path, { cwd: this._meta(pid).cwd }),
      readlink: (pid, { path }) => this.vfs.readlink(path, { cwd: this._meta(pid).cwd }),
      chmod: (pid, { path, mode }) => this.vfs.chmod(path, mode, { cwd: this._meta(pid).cwd, user: this._meta(pid).uid }),
      chown: (pid, { path, ownerUid, groupGid }) => this.vfs.chown(path, ownerUid, groupGid, { cwd: this._meta(pid).cwd, user: this._meta(pid).uid }),
      access: (pid, { path, action = "read" }) => {
        const meta = this._meta(pid);
        const st = this.vfs.stat(path, { cwd: meta.cwd });
        return this.permissions.checkAccess(meta.uid, st, action);
      },
      df: () => this.vfs.df(),
      fork: (pid, { name } = {}) => this.spawn(name ?? `${this.scheduler.get(pid).name}-child`, {
        parentPid: pid, uid: this._meta(pid).uid, cwd: this._meta(pid).cwd,
      }).pid,
      spawn: (pid, { name, program, args, priority }) => this.spawn(name, {
        parentPid: pid, uid: this._meta(pid).uid, program, args, priority,
      }).pid,
      exit: (pid, { code = 0 } = {}) => this.exitProcess(pid, code),
      wait: (pid, { childPid } = {}) => this.scheduler.wait(pid, { childPid }),
      kill: (pid, { targetPid, signal = "SIGTERM" }) => this.kill(pid, targetPid, signal),
      sleep: (pid, { ticks }) => this.scheduler.sleep(pid, ticks),
      yield: (pid) => this.scheduler.yield(pid),
      ps: () => this.scheduler.ps(),
      nice: (pid, { targetPid = pid, delta }) => {
        if (targetPid !== pid && this._meta(pid).uid !== 0) throw kerr("EPERM", "renicing others needs root");
        return this.scheduler.nice(targetPid, delta);
      },
      malloc: (pid, { size, tag }) => this.allocator.alloc(size, { owner: pid, tag: tag ?? null }),
      calloc: (pid, { count, elementSize }) => this.allocator.calloc(count, elementSize, { owner: pid }),
      free: (pid, { id }) => {
        const block = this.allocator.get(id);
        if (block.owner !== pid && this._meta(pid).uid !== 0) throw kerr("EPERM", `block ${id} owned by ${block.owner}`);
        return this.allocator.free(id);
      },
      realloc: (pid, { id, size }) => this.allocator.realloc(id, size),
      meminfo: () => this.allocator.stats(),
      pipe: (pid, { capacity } = {}) => {
        const pipe = this.ipc.createPipe(capacity);
        const readFd = this._allocFd(pid);
        this.fdTables.get(pid).set(readFd, { kind: "pipe-read", pipeId: pipe.id });
        const writeFd = this._allocFd(pid);
        this.fdTables.get(pid).set(writeFd, { kind: "pipe-write", pipeId: pipe.id });
        return { pipeId: pipe.id, readFd, writeFd };
      },
      msgget: (pid, { maxMessages, maxMessageBytes } = {}) => this.ipc.createQueue({ maxMessages, maxMessageBytes }).id,
      msgsnd: (pid, { queueId, type, payload, priority }) =>
        this.ipc.getQueue(queueId).send(type, payload, { senderPid: pid, priority }),
      msgrcv: (pid, { queueId, type = 0 }) => this.ipc.getQueue(queueId).receive(type),
      signal: (pid, { signal, disposition }) =>
        this.ipc.signals.onSignal(pid, signal, disposition === "ignore" ? "ignore" : "default"),
      sigmask: (pid, { signal }) => this.ipc.signals.mask(pid, signal),
      sigunmask: (pid, { signal }) => this.ipc.signals.unmask(pid, signal),
      dmesg: (pid, { tail = 50 } = {}) => this.dmesg(tail),
    };
  }
  kill(senderPid, targetPid, signal = "SIGTERM") {
    this._requireBooted();
    const name = signalName(signal);
    const sender = this._meta(senderPid);
    const target = this.scheduler.get(targetPid);
    if (!this.permissions.canSignal(sender.uid, target.ownerUid)) {
      throw kerr("EPERM", `uid ${sender.uid} cannot signal pid ${targetPid}`);
    }
    const result = this.ipc.signals.send(targetPid, name, { fromPid: senderPid });
    if (result.action === "terminate") {
      this.exitProcess(targetPid, 128 + result.number, name);
    } else if (result.action === "stop") {
      this.scheduler.stop(targetPid);
    } else if (result.action === "continue") {
      if (target.state === "stopped") this.scheduler.resume(targetPid);
    }
    this.log("info", `kill pid=${targetPid} signal=${name} action=${result.action} from=${senderPid}`);
    return result;
  }
  stdoutOf(pid) {
    const desc = this.fdTables.get(pid)?.get(STDOUT);
    return desc ? desc.buffer.join("") : "";
  }
  stderrOf(pid) {
    const desc = this.fdTables.get(pid)?.get(STDERR);
    return desc ? desc.buffer.join("") : "";
  }
  // Step the machine: each tick the scheduler picks a process; if it has a
  // generator task, advance it by one yielded syscall. Sleeping/blocked
  // tasks simply do not get dispatched until woken.
  runTicks(ticks = 1) {
    this._requireBooted();
    assertInteger(ticks, "ticks", { min: 1, max: 100000 });
    const events = [];
    for (let i = 0; i < ticks; i++) {
      const [step] = this.scheduler.tick(1);
      events.push(step);
      if (step.pid === null || step.pid === 1) continue;
      const task = this.tasks.get(step.pid);
      if (!task || task.done) continue;
      const pcb = this.scheduler.get(step.pid);
      if (pcb.state !== "running") continue;
      let yielded;
      try {
        yielded = task.iterator.next(task.lastResult);
      } catch (e) {
        task.done = true;
        this.log("warn", `pid=${step.pid} crashed: ${e.message}`);
        this.exitProcess(step.pid, 1);
        continue;
      }
      if (yielded.done) {
        task.done = true;
        task.result = yielded.value;
        this.exitProcess(step.pid, typeof yielded.value === "number" ? yielded.value : 0);
        continue;
      }
      const request = yielded.value;
      if (request && typeof request === "object" && request.syscall) {
        const result = this.syscallSafe(step.pid, request.syscall, request.args ?? {});
        task.lastResult = result.ok ? result.value : { error: result.error };
        if (request.syscall === "exit") task.done = true;
      } else {
        task.lastResult = undefined;
      }
    }
    return events;
  }
  runUntilIdle(maxTicks = 10000) {
    let elapsed = 0;
    while (elapsed < maxTicks) {
      const active = this.scheduler.list().some((p) =>
        p.pid !== 1 && ["ready", "running", "sleeping"].includes(p.state));
      if (!active) break;
      this.runTicks(1);
      elapsed++;
    }
    return { elapsed, idle: elapsed < maxTicks, tick: this.scheduler.tickCount };
  }
  // --- snapshot / restore ------------------------------------------------------
  snapshot(meta = {}) {
    this._requireBooted();
    const sections = {
      kernel: {
        hostname: this.hostname, memoryBytes: this.memoryBytes,
        bootCount: this.bootCount, mounts: this.mounts,
        processMeta: [...this.processMeta.entries()].map(([pid, m]) => ({ pid, ...m })),
        // fd tables: file/pipe descriptors survive; stdio buffers are kept
        // so a restored machine still shows what was printed.
        fdTables: [...this.fdTables.entries()].map(([pid, table]) => ({
          pid, fds: [...table.entries()].map(([fd, desc]) => ({ fd, ...desc })),
        })),
        dmesg: this.dmesgLog.slice(-256),
      },
      permissions: this.permissions.serialize(),
      vfs: this.vfs.serialize(),
      scheduler: this.scheduler.serialize(),
      allocator: this.allocator.serialize(),
      ipc: this.ipc.serialize(),
    };
    return createSnapshot(sections, { createdTick: this.scheduler.tickCount, hostname: this.hostname, ...meta });
  }
  restore(envelope) {
    const parsed = parseSnapshot(envelope);
    const s = parsed.sections;
    for (const required of ["kernel", "permissions", "vfs", "scheduler", "allocator", "ipc"]) {
      if (!(required in s)) throw kerr("EINVAL", `snapshot missing section ${required}`);
    }
    this.permissions = PermissionManager.deserialize(s.permissions);
    this.vfs = VFS.deserialize(s.vfs, { permissions: this.permissions });
    this.scheduler = Scheduler.deserialize(s.scheduler);
    this.allocator = Allocator.deserialize(s.allocator);
    this.ipc = IPCManager.deserialize(s.ipc);
    this.hostname = s.kernel.hostname;
    this.memoryBytes = s.kernel.memoryBytes;
    this.bootCount = s.kernel.bootCount;
    this.mounts = s.kernel.mounts ?? [{ path: "/", type: "pawfs", options: "rw" }];
    this.dmesgLog = s.kernel.dmesg ?? [];
    this.processMeta = new Map(s.kernel.processMeta.map((m) => [m.pid, {
      uid: m.uid, gid: m.gid, cwd: m.cwd, umask: m.umask, env: m.env,
    }]));
    this.fdTables = new Map();
    for (const { pid, fds } of s.kernel.fdTables ?? []) {
      const table = new Map();
      for (const desc of fds) {
        const { fd, ...rest } = desc;
        // File handles do not survive: reopen by path so offsets reset to 0,
        // which is documented restore semantics (like a reboot).
        if (rest.kind === "file") {
          try {
            rest.handle = this.vfs.open(rest.path, "r+", { pid });
          } catch {
            continue; // file vanished or read-only: drop the descriptor
          }
        }
        table.set(fd, rest);
      }
      this.fdTables.set(pid, table);
    }
    this.tasks = new Map(); // generator continuations are not serializable
    this.panicked = null;
    this.booted = true;
    this.log("info", `restored snapshot from tick ${parsed.meta.createdTick} (sections: ${Object.keys(s).join(", ")})`);
    return { restored: true, tick: this.scheduler.tickCount, sections: Object.keys(s) };
  }
  verifySnapshot(envelope) { return verifySnapshot(envelope); }
  diffAgainstSnapshot(envelope) { return diffSnapshots(this.snapshot(), envelope); }
  // Crash + journal recovery: the VFS is rebuilt purely from its WAL, the
  // rest of the machine reboots fresh. Models an unclean shutdown.
  crashAndRecover({ tearLastRecord = false } = {}) {
    const journal = structuredClone(this.vfs.journal);
    if (tearLastRecord && journal.length > 0) {
      journal[journal.length - 1] = { ...journal[journal.length - 1], payload: { torn: true } };
    }
    this.panic("simulated crash");
    const { vfs, replayed, discarded, torn } = VFS.recover(journal, { permissions: this.permissions, baseState: this.vfs.checkpointState() });
    this.vfs = vfs;
    this.scheduler = new Scheduler();
    this.allocator = new Allocator(this.memoryBytes, { strategy: "best-fit" });
    this.ipc = new IPCManager();
    this.tasks = new Map();
    this.fdTables = new Map();
    this.processMeta = new Map();
    this.panicked = null;
    this.booted = false;
    const boot = this.boot();
    this.log("warn", `journal recovery: replayed=${replayed} discarded=${discarded} torn=${torn}`);
    return { replayed, discarded, torn, boot };
  }
  stats() {
    return {
      hostname: this.hostname, version: KERNEL_VERSION, booted: this.booted,
      bootCount: this.bootCount, tick: this.scheduler.tickCount,
      scheduler: this.scheduler.stats(),
      memory: this.allocator.stats(),
      filesystem: this.vfs.df(),
      journal: this.vfs.journalStats(),
      ipc: this.ipc.stats(),
      users: this.permissions.listUsers().length,
      groups: this.permissions.listGroups().length,
      tasks: this.tasks.size,
      fairness: this.scheduler.fairness(),
    };
  }
  // Small /proc-style introspection rendered as text, TempleOS-flavoured.
  procFile(path) {
    const normalized = normalizePath(path);
    if (normalized === "/proc/uptime") return `${this.scheduler.tickCount}\n`;
    if (normalized === "/proc/meminfo") {
      const m = this.allocator.stats();
      return `MemTotal: ${m.heapSize}\nMemFree: ${m.freeBytes}\nMemUsed: ${m.usedBytes}\nLargestFree: ${m.largestFreeBlock}\n`;
    }
    if (normalized === "/proc/loadavg") return `${this.scheduler.stats().loadAverage}\n`;
    const pidMatch = normalized.match(/^\/proc\/(\d+)\/status$/);
    if (pidMatch) {
      const p = this.scheduler.get(Number(pidMatch[1]));
      return `Name:\t${p.name}\nPid:\t${p.pid}\nState:\t${p.state}\nUid:\t${p.ownerUid}\nCpuTicks:\t${p.cpuTicks}\n`;
    }
    throw kerr("ENOENT", normalized);
  }
  lsLong(path = "/", uid = 0) {
    const names = this.vfs.readdir(path, { user: uid });
    return names.map((name) => {
      const st = this.vfs.lstat(joinPath(path, name));
      const owner = this.permissions.users.get(st.ownerUid)?.name ?? String(st.ownerUid);
      const group = this.permissions.groups.get(st.groupGid)?.name ?? String(st.groupGid);
      const typeChar = st.type === "dir" ? "d" : st.type === "symlink" ? "l" : "-";
      return `${typeChar}${formatMode(st.mode)} ${owner} ${group} ${st.size} ${name}${st.type === "symlink" ? ` -> ${st.target}` : ""}`;
    });
  }
}
export function bootKernel(opts = {}) {
  const kernel = new Kernel(opts);
  kernel.boot();
  return kernel;
}
