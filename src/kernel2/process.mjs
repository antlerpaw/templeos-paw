// Processes: PCB, fork/exec/exit/wait, credentials, signal state & delivery.
import {
  PROCESS_STATES, SIGNALS, SIGNAL_NAMES, SIG_DFL, SIG_IGN, SIG_BLOCK,
  SIG_UNBLOCK, SIG_SETMASK, UNCATCHABLE, signalNumber, signalName,
  defaultSignalAction, CLONE_VM, CLONE_FILES, CLONE_SIGHAND, CLONE_FS,
  WAIT_WNOHANG, WAIT_WUNTRACED, fail,
} from './constants.mjs';
import { AddressSpace } from './vm.mjs';
import { makeStdio } from './pipes.mjs';
import { loadElf, parseElf } from './elf.mjs';
import { initSched } from './scheduler.mjs';

let nextTid = 1;

export class SignalState {
  constructor() {
    this.pending = new Set();
    this.blocked = new Set();
    this.handlers = new Map(); // sig -> SIG_DFL | SIG_IGN | function
    this.queue = []; // {sig, senderPid, value} for realtime-ish info
    this.delivered = 0;
    this.ignored = 0;
  }
  send(sig, { senderPid = 0, value = null } = {}) {
    const num = signalNumber(sig);
    if (this.handlers.get(num) === SIG_IGN && !UNCATCHABLE.has(num)) {
      this.ignored++;
      return { queued: false, ignored: true };
    }
    // Standard signals coalesce: only one pending instance.
    const already = this.pending.has(num);
    this.pending.add(num);
    this.queue.push({ sig: num, senderPid, value });
    if (num === SIGNALS.SIGCONT) {
      for (const stop of [SIGNALS.SIGSTOP, SIGNALS.SIGTSTP, SIGNALS.SIGTTIN, SIGNALS.SIGTTOU]) {
        this.pending.delete(stop);
      }
    }
    if ([SIGNALS.SIGSTOP, SIGNALS.SIGTSTP, SIGNALS.SIGTTIN, SIGNALS.SIGTTOU].includes(num)) {
      this.pending.delete(SIGNALS.SIGCONT);
    }
    return { queued: true, coalesced: already };
  }
  setHandler(sig, handler) {
    const num = signalNumber(sig);
    if (UNCATCHABLE.has(num)) fail('EINVAL', `cannot catch ${signalName(num)}`);
    const previous = this.handlers.get(num) ?? SIG_DFL;
    if (handler === SIG_DFL) this.handlers.delete(num);
    else this.handlers.set(num, handler);
    if (handler === SIG_IGN) this.pending.delete(num);
    return previous;
  }
  getHandler(sig) { return this.handlers.get(signalNumber(sig)) ?? SIG_DFL; }
  setMask(how, signals = []) {
    const previous = new Set(this.blocked);
    const nums = signals.map(signalNumber).filter((s) => !UNCATCHABLE.has(s));
    if (how === SIG_BLOCK) nums.forEach((s) => this.blocked.add(s));
    else if (how === SIG_UNBLOCK) nums.forEach((s) => this.blocked.delete(s));
    else if (how === SIG_SETMASK) this.blocked = new Set(nums);
    else fail('EINVAL', 'sigprocmask how');
    return previous;
  }
  isBlocked(sig) { return this.blocked.has(signalNumber(sig)); }
  deliverable() {
    return [...this.pending].filter((sig) => !this.blocked.has(sig) || UNCATCHABLE.has(sig))
      .sort((a, b) => a - b);
  }
  hasDeliverable() { return this.deliverable().length > 0; }
  dequeue() {
    const ready = this.deliverable();
    if (!ready.length) return null;
    const sig = ready[0];
    this.pending.delete(sig);
    const infoIndex = this.queue.findIndex((q) => q.sig === sig);
    const info = infoIndex >= 0 ? this.queue.splice(infoIndex, 1)[0] : { sig, senderPid: 0 };
    this.delivered++;
    return info;
  }
  fork() {
    const copy = new SignalState();
    copy.blocked = new Set(this.blocked);
    copy.handlers = new Map(this.handlers);
    // Pending signals are NOT inherited across fork.
    return copy;
  }
  execReset() {
    // Caught handlers reset to default; ignored stay ignored; mask preserved.
    for (const [sig, handler] of [...this.handlers]) {
      if (handler !== SIG_IGN) this.handlers.delete(sig);
    }
    this.pending.clear();
    this.queue = [];
  }
  describe() {
    return {
      pending: [...this.pending].map(signalName),
      blocked: [...this.blocked].map(signalName),
      handlers: Object.fromEntries([...this.handlers].map(([sig, h]) => [
        signalName(sig), h === SIG_IGN ? 'SIG_IGN' : typeof h === 'function' ? 'handler' : 'SIG_DFL',
      ])),
      delivered: this.delivered, ignored: this.ignored,
    };
  }
}

export class Process {
  constructor({ pid, ppid = 0, name = '', addressSpace, fdTable = null,
    uid = 1000, gid = 1000, cwd = '/', program = null } = {}) {
    this.pid = pid;
    this.tid = nextTid++;
    this.ppid = ppid;
    this.pgid = pid;
    this.sid = pid;
    this.name = name || `proc-${pid}`;
    this.comm = this.name.slice(0, 15);
    this.state = PROCESS_STATES.NEW;
    this.addressSpace = addressSpace;
    this.fdTable = fdTable ?? makeStdio();
    this.signals = new SignalState();
    this.uid = uid; this.euid = uid; this.suid = uid;
    this.gid = gid; this.egid = gid; this.sgid = gid;
    this.groups = [gid];
    this.cwd = cwd;
    this.umask = 0o022;
    this.program = program; // optional fn(proc, kernel) run per slice
    this.entryPoint = 0;
    this.stackPointer = 0;
    this.argv = [];
    this.envp = [];
    this.children = new Set();
    this.exitCode = null;
    this.exitSignal = null;
    this.coreDumped = false;
    this.stoppedBy = null;
    this.createdAt = 0;
    this.exitedAt = null;
    this.cpuTicks = 0;
    this.syscallCount = 0;
    this.pageFaults = 0;
    this.voluntarySwitches = 0;
    this.involuntarySwitches = 0;
    this.waitChannel = null; // string describing what it blocks on
    this.alarmAt = null;
    this.tty = null;
    initSched(this);
  }
  get isZombie() { return this.state === PROCESS_STATES.ZOMBIE; }
  get isAlive() { return ![PROCESS_STATES.ZOMBIE, PROCESS_STATES.DEAD].includes(this.state); }
  get isStopped() { return this.state === PROCESS_STATES.STOPPED; }
  exitStatus() {
    if (this.exitSignal !== null) return 128 + this.exitSignal;
    return this.exitCode ?? 0;
  }
  waitStatus() {
    // wait(2) encoding: exited -> code<<8, signalled -> sig, stopped -> 0x7f|sig<<8
    if (this.state === PROCESS_STATES.STOPPED) return 0x7f | ((this.stoppedBy ?? 0) << 8);
    if (this.exitSignal !== null) return this.exitSignal | (this.coreDumped ? 0x80 : 0);
    return (this.exitCode ?? 0) << 8;
  }
  describe() {
    return {
      pid: this.pid, ppid: this.ppid, pgid: this.pgid, sid: this.sid,
      name: this.name, state: this.state, uid: this.uid, euid: this.euid,
      gid: this.gid, cwd: this.cwd, cpuTicks: this.cpuTicks,
      syscallCount: this.syscallCount, exitCode: this.exitCode,
      exitSignal: this.exitSignal, waitChannel: this.waitChannel,
      children: [...this.children],
      schedLevel: this.sched.level, nice: this.sched.nice,
      rssBytes: this.addressSpace ? this.addressSpace.rss() : 0,
      openFds: this.fdTable ? this.fdTable.size : 0,
    };
  }
  statusText() {
    const d = this.describe();
    return [
      `Name:\t${this.comm}`, `State:\t${this.state}`, `Pid:\t${d.pid}`,
      `PPid:\t${d.ppid}`, `Uid:\t${this.uid}\t${this.euid}\t${this.suid}`,
      `Gid:\t${this.gid}\t${this.egid}\t${this.sgid}`,
      `VmRSS:\t${Math.round(d.rssBytes / 1024)} kB`,
      `Threads:\t1`, `SigPnd:\t${this.signals.pending.size}`,
    ].join('\n');
  }
}

export class ProcessTable {
  constructor({ physical, tlb = null, onConsoleWrite = null } = {}) {
    if (!physical) fail('EINVAL', 'ProcessTable needs physical memory');
    this.physical = physical;
    this.tlb = tlb;
    this.onConsoleWrite = onConsoleWrite;
    this.processes = new Map();
    this.nextPid = 1;
    this.totalForks = 0;
    this.totalExecs = 0;
    this.totalExits = 0;
    this.reaped = 0;
  }
  _allocPid() {
    let pid = this.nextPid;
    while (this.processes.has(pid)) pid = pid >= 4194304 ? 2 : pid + 1;
    this.nextPid = pid + 1;
    return pid;
  }
  create({ name = '', ppid = 0, uid = 1000, gid = 1000, cwd = '/',
    program = null, fdTable = null } = {}) {
    const pid = this._allocPid();
    const addressSpace = new AddressSpace({
      physical: this.physical, tlb: this.tlb, owner: pid,
    });
    const proc = new Process({
      pid, ppid, name, addressSpace, uid, gid, cwd, program,
      fdTable: fdTable ?? makeStdio({ onWrite: this.onConsoleWrite }),
    });
    this.processes.set(pid, proc);
    const parent = this.processes.get(ppid);
    if (parent) parent.children.add(pid);
    return proc;
  }
  get(pid) { return this.processes.get(pid) ?? null; }
  mustGet(pid) {
    const proc = this.get(pid);
    if (!proc) fail('ESRCH', `no process ${pid}`);
    return proc;
  }
  all() { return [...this.processes.values()].sort((a, b) => a.pid - b.pid); }
  alive() { return this.all().filter((p) => p.isAlive); }
  zombies() { return this.all().filter((p) => p.isZombie); }
  childrenOf(pid) { return this.all().filter((p) => p.ppid === pid); }
  processGroup(pgid) { return this.all().filter((p) => p.pgid === pgid); }
  fork(parent, { cloneFlags = 0 } = {}) {
    if (!parent.isAlive) fail('ESRCH', 'fork from dead process');
    const pid = this._allocPid();
    const addressSpace = (cloneFlags & CLONE_VM)
      ? parent.addressSpace
      : parent.addressSpace.fork({ owner: pid });
    const fdTable = (cloneFlags & CLONE_FILES) ? parent.fdTable : parent.fdTable.fork();
    const child = new Process({
      pid, ppid: parent.pid, name: parent.name, addressSpace, fdTable,
      uid: parent.uid, gid: parent.gid, cwd: parent.cwd,
      program: parent.program,
    });
    child.euid = parent.euid; child.suid = parent.suid;
    child.egid = parent.egid; child.sgid = parent.sgid;
    child.groups = [...parent.groups];
    child.pgid = parent.pgid;
    child.sid = parent.sid;
    child.umask = parent.umask;
    child.argv = [...parent.argv];
    child.envp = [...parent.envp];
    child.entryPoint = parent.entryPoint;
    child.stackPointer = parent.stackPointer;
    child.signals = (cloneFlags & CLONE_SIGHAND) ? parent.signals : parent.signals.fork();
    if (cloneFlags & CLONE_FS) child.cwd = parent.cwd;
    child.forkReturn = 0; // fork returns 0 in the child
    child.justForked = true;
    child.sched.level = parent.sched.level;
    child.sched.nice = parent.sched.nice;
    child.state = PROCESS_STATES.READY;
    this.processes.set(pid, child);
    parent.children.add(pid);
    this.totalForks++;
    return child;
  }
  exec(proc, elfBytes, { argv = [], envp = [], name = null } = {}) {
    const parsed = parseElf(elfBytes); // validate before destroying old image
    const oldSpace = proc.addressSpace;
    const newSpace = new AddressSpace({
      physical: this.physical, tlb: this.tlb, owner: proc.pid,
    });
    let loaded;
    try {
      loaded = loadElf(parsed, newSpace, { name: name ?? proc.name });
    } catch (err) {
      newSpace.destroy();
      throw err;
    }
    const { stackPointer } = newSpace.setupStack({
      argv: argv.length ? argv : [name ?? proc.name], envp,
    });
    // Point of no return: swap images, close CLOEXEC fds, reset handlers.
    proc.addressSpace = newSpace;
    if (oldSpace !== newSpace) oldSpace.destroy();
    proc.fdTable.closeOnExec();
    proc.signals.execReset();
    proc.entryPoint = loaded.entry;
    proc.stackPointer = stackPointer;
    proc.argv = argv;
    proc.envp = envp;
    if (name) { proc.name = name; proc.comm = name.slice(0, 15); }
    // Credentials: euid/suid reset to real uid unless setuid binary (not modelled).
    proc.euid = proc.uid; proc.suid = proc.uid;
    proc.egid = proc.gid; proc.sgid = proc.gid;
    this.totalExecs++;
    return loaded;
  }
  exit(proc, code = 0, { signal = null, core = false } = {}) {
    if (proc.isZombie || proc.state === PROCESS_STATES.DEAD) return proc;
    proc.exitCode = signal === null ? (code & 0xff) : null;
    proc.exitSignal = signal;
    proc.coreDumped = core;
    proc.state = PROCESS_STATES.ZOMBIE;
    this.totalExits++;
    // Release resources now; the zombie keeps only exit status for wait().
    if (proc.fdTable) proc.fdTable.closeAll();
    if (proc.addressSpace && !proc.addressSpace.destroyed) proc.addressSpace.destroy();
    // Orphaned children are reparented to init (pid 1) or nearest subreaper.
    for (const child of this.childrenOf(proc.pid)) {
      child.ppid = this.processes.has(1) && proc.pid !== 1 ? 1 : 0;
      const init = this.processes.get(1);
      if (init && child.ppid === 1) init.children.add(child.pid);
      if (child.isZombie && child.ppid === 1) this.reap(child); // init reaps at once
    }
    proc.children.clear();
    const parent = this.processes.get(proc.ppid);
    if (parent && parent.isAlive) {
      parent.signals.send(SIGNALS.SIGCHLD, { senderPid: proc.pid });
    }
    if (proc.pid === 1) {
      // Init exiting is a kernel panic in real life; keep the zombie visible.
      proc.state = PROCESS_STATES.ZOMBIE;
    }
    return proc;
  }
  reap(proc) {
    const parent = this.processes.get(proc.ppid);
    if (parent) parent.children.delete(proc.pid);
    this.processes.delete(proc.pid);
    proc.state = PROCESS_STATES.DEAD;
    this.reaped++;
    return proc;
  }
  waitpid(parent, pid = -1, { options = 0 } = {}) {
    const candidates = this.childrenOf(parent.pid).filter((child) => {
      if (pid > 0) return child.pid === pid;
      if (pid === 0) return child.pgid === parent.pgid;
      if (pid < -1) return child.pgid === -pid;
      return true;
    });
    if (candidates.length === 0) fail('ECHILD', 'no child processes');
    const zombie = candidates.find((c) => c.isZombie);
    if (zombie) {
      const result = { pid: zombie.pid, status: zombie.waitStatus(),
        exitCode: zombie.exitCode, exitSignal: zombie.exitSignal };
      this.reap(zombie);
      return result;
    }
    if (options & WAIT_WUNTRACED) {
      const stopped = candidates.find((c) => c.isStopped);
      if (stopped) return { pid: stopped.pid, status: stopped.waitStatus(), stopped: true };
    }
    if (options & WAIT_WNOHANG) return { pid: 0, status: 0 };
    return null; // caller blocks the parent
  }
  kill(target, sig, { sender = null } = {}) {
    const num = sig === 0 ? 0 : signalNumber(sig); // signal 0 = existence check
    let targets;
    if (target > 0) targets = [this.mustGet(target)];
    else if (target === 0) {
      if (!sender) fail('EINVAL', 'kill(0) needs sender');
      targets = this.processGroup(sender.pgid);
    } else if (target === -1) targets = this.alive().filter((p) => p.pid !== 1);
    else targets = this.processGroup(-target);
    if (targets.length === 0) fail('ESRCH', 'no such process group');
    let delivered = 0;
    for (const proc of targets) {
      if (sender && sender.euid !== 0 && sender.euid !== proc.uid && sender.euid !== proc.suid) {
        continue; // permission denied for this target
      }
      if (num === 0) { delivered++; continue; } // existence check
      if (proc.isZombie) continue;
      proc.signals.send(num, { senderPid: sender ? sender.pid : 0 });
      delivered++;
    }
    if (delivered === 0) fail('EPERM', 'no permission to signal');
    return delivered;
  }
  // Deliver at most one pending signal; returns an action descriptor.
  deliverSignal(proc) {
    const info = proc.signals.dequeue();
    if (!info) return null;
    const handler = proc.signals.getHandler(info.sig);
    if (handler === SIG_IGN) return { sig: info.sig, action: 'ignore' };
    if (typeof handler === 'function') {
      handler(info.sig, info, proc);
      return { sig: info.sig, action: 'handler' };
    }
    const action = defaultSignalAction(info.sig);
    if (action === 'ignore') return { sig: info.sig, action };
    if (action === 'stop') {
      proc.state = PROCESS_STATES.STOPPED;
      proc.stoppedBy = info.sig;
      const parent = this.processes.get(proc.ppid);
      if (parent) parent.signals.send(SIGNALS.SIGCHLD, { senderPid: proc.pid });
      return { sig: info.sig, action };
    }
    if (action === 'continue') {
      if (proc.state === PROCESS_STATES.STOPPED) proc.state = PROCESS_STATES.READY;
      proc.stoppedBy = null;
      return { sig: info.sig, action };
    }
    // terminate / core
    this.exit(proc, 0, { signal: info.sig, core: action === 'core' });
    return { sig: info.sig, action };
  }
  deliverAll(proc, max = 64) {
    const actions = [];
    for (let i = 0; i < max && proc.isAlive && proc.signals.hasDeliverable(); i++) {
      const result = this.deliverSignal(proc);
      if (!result) break;
      actions.push(result);
      if (proc.isZombie) break;
    }
    return actions;
  }
  setpgid(proc, pgid) {
    if (proc.sid === proc.pid) fail('EPERM', 'session leader cannot change pgid');
    proc.pgid = pgid === 0 ? proc.pid : pgid;
    return proc.pgid;
  }
  setsid(proc) {
    if (proc.pgid === proc.pid) fail('EPERM', 'process group leader cannot setsid');
    proc.sid = proc.pid;
    proc.pgid = proc.pid;
    proc.tty = null;
    return proc.sid;
  }
  stats() {
    const byState = {};
    for (const proc of this.all()) byState[proc.state] = (byState[proc.state] ?? 0) + 1;
    return {
      total: this.processes.size, byState, nextPid: this.nextPid,
      totalForks: this.totalForks, totalExecs: this.totalExecs,
      totalExits: this.totalExits, reaped: this.reaped,
      zombies: this.zombies().length,
    };
  }
  ps() {
    const header = '  PID  PPID  PGID STAT     RSS COMMAND';
    const lines = this.all().map((p) => {
      const stat = { running: 'R', ready: 'R', blocked: 'S', stopped: 'T', zombie: 'Z', new: 'N', dead: 'X' }[p.state] ?? '?';
      const rss = p.addressSpace && !p.addressSpace.destroyed ? Math.round(p.addressSpace.rss() / 1024) : 0;
      return `${String(p.pid).padStart(5)} ${String(p.ppid).padStart(5)} ${String(p.pgid).padStart(5)} ${stat.padEnd(4)} ${String(rss).padStart(7)} ${p.name}`;
    });
    return [header, ...lines].join('\n');
  }
}
export { SIGNAL_NAMES };
