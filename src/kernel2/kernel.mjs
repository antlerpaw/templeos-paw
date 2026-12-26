// Kernel: boots init, owns all subsystems, runs the tick loop, blocking I/O.
import {
  PROCESS_STATES, SIGNALS, PROT_READ, PROT_WRITE, MAP_PRIVATE,
  MAP_ANONYMOUS, fail,
} from './constants.mjs';
import { PhysicalMemory } from './frames.mjs';
import { TLB } from './paging.mjs';
import { ProcessTable } from './process.mjs';
import { MLFQScheduler } from './scheduler.mjs';
import { FutexTable } from './futex.mjs';
import { createPipePair } from './pipes.mjs';
import { createSyscallTable, installDemoProgram } from './syscalls.mjs';
import { buildElf } from './elf.mjs';

export class Kernel {
  constructor({ totalFrames = 16384, reservedFrames = 256, tlbCapacity = 128,
    schedulerOptions = {} } = {}) {
    this.physical = new PhysicalMemory({ totalFrames, reservedFrames });
    this.tlb = new TLB({ capacity: tlbCapacity });
    this.consoleOutput = '';
    this.onConsoleWrite = (bytes) => {
      this.consoleOutput += new TextDecoder().decode(bytes);
    };
    this.processes = new ProcessTable({
      physical: this.physical, tlb: this.tlb, onConsoleWrite: this.onConsoleWrite,
    });
    this.scheduler = new MLFQScheduler(schedulerOptions);
    this.futex = new FutexTable();
    this.files = new Map();
    this.tickCount = 0;
    this.booted = false;
    this.panicked = null;
    this.dmesgLog = [];
    this.blockedOn = new Map(); // pid -> {channel, retry}
    this.alarms = new Map(); // pid -> tick
    this.init = null;
    this.syscalls = createSyscallTable(this);
    this._installFilesystem();
  }
  _installFilesystem() {
    const dir = (path) => this.files.set(path,
      { path, data: new Uint8Array(0), mode: 0o755, uid: 0, gid: 0, isDirectory: true });
    const file = (path, text, mode = 0o644) => this.files.set(path,
      { path, data: new TextEncoder().encode(text), mode, uid: 0, gid: 0 });
    dir('/'); dir('/bin'); dir('/etc'); dir('/home'); dir('/tmp'); dir('/dev'); dir('/proc');
    file('/etc/hostname', 'pawbox\n');
    file('/etc/os-release', 'NAME="TempleOS-paw"\nVERSION="9 (kernel2)"\n');
    file('/proc/version', 'TempleOS-paw kernel2 run9 (MLFQ COW futex ELF)\n');
    installDemoProgram(this, '/bin/paw');
    installDemoProgram(this, '/bin/init');
  }
  log(message) {
    const line = `[${String(this.tickCount).padStart(6, '0')}] ${message}`;
    this.dmesgLog.push(line);
    if (this.dmesgLog.length > 500) this.dmesgLog.shift();
    return line;
  }
  dmesg() { return this.dmesgLog.join('\n'); }
  boot({ initProgram = null } = {}) {
    if (this.booted) fail('EBUSY', 'kernel already booted');
    this.log('TempleOS-paw kernel2 booting');
    this.log(`physical memory: ${this.physical.totalFrames} frames, ${this.physical.reserved.size} reserved`);
    this.log(`TLB: ${this.tlb.capacity} entries, MLFQ: ${this.scheduler.levels} levels quanta=${this.scheduler.quanta.join('/')}`);
    this.init = this.processes.create({ name: 'init', ppid: 0, uid: 0, gid: 0, program: initProgram });
    this.init.state = PROCESS_STATES.READY;
    const elf = buildElf({});
    this.processes.exec(this.init, elf, { argv: ['/bin/init'], name: 'init' });
    this.init.program = initProgram;
    this.scheduler.enqueue(this.init);
    this.booted = true;
    this.log('init started as pid 1');
    return this.init;
  }
  spawn(name, { program = null, argv = [], envp = [], uid = 1000, gid = 1000,
    parent = null, elf = null } = {}) {
    if (!this.booted) this.boot();
    const proc = this.processes.create({
      name, ppid: parent ? parent.pid : 1, uid, gid, program,
    });
    if (parent) parent.children.add(proc.pid);
    else if (this.init) this.init.children.add(proc.pid);
    this.processes.exec(proc, elf ?? buildElf({}), { argv: argv.length ? argv : [name], envp, name });
    proc.program = program;
    proc.state = PROCESS_STATES.READY;
    this.scheduler.enqueue(proc);
    this.log(`spawned ${name} pid=${proc.pid}`);
    return proc;
  }
  forkProcess(parent) {
    const child = this.processes.fork(parent);
    child.program = parent.program;
    this.scheduler.enqueue(child);
    return child;
  }
  execProcess(proc, elfBytes, options = {}) {
    const wasCurrent = this.scheduler.current === proc;
    const loaded = this.processes.exec(proc, elfBytes, options);
    if (!wasCurrent && proc.state === PROCESS_STATES.READY
      && !this.scheduler.contains(proc)) this.scheduler.enqueue(proc);
    return loaded;
  }
  exitProcess(proc, code = 0, options = {}) {
    this.scheduler.remove(proc);
    this.blockedOn.delete(proc.pid);
    this.alarms.delete(proc.pid);
    this.futex.cancelPid(proc.pid);
    this.processes.exit(proc, code, options);
    proc.exitedAt = this.tickCount;
    this.log(`pid ${proc.pid} (${proc.name}) exited code=${proc.exitCode} signal=${proc.exitSignal}`);
    this.wakeWaiters();
    if (proc.pid === 1 && this.booted) this.panic('init exited');
    return proc;
  }
  panic(message) {
    this.panicked = message;
    this.log(`KERNEL PANIC: ${message}`);
    return message;
  }
  resolvePath(proc, path) {
    if (typeof path !== 'string' || path.length === 0) fail('EINVAL', 'empty path');
    const absolute = path.startsWith('/') ? path : `${proc.cwd.replace(/\/$/, '')}/${path}`;
    const parts = [];
    for (const part of absolute.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') parts.pop();
      else parts.push(part);
    }
    return `/${parts.join('/')}`;
  }
  pipeSyscall(proc, { nonBlocking = false, cloexec = false } = {}) {
    const { readEnd, writeEnd } = createPipePair({ nonBlocking, cloexec });
    const readFd = proc.fdTable.install(readEnd, { cloexec });
    let writeFd;
    try {
      writeFd = proc.fdTable.install(writeEnd, { cloexec });
    } catch (err) {
      proc.fdTable.close(readFd);
      writeEnd.unref();
      throw err;
    }
    return [readFd, writeFd];
  }
  // Blocking model: the syscall returns a marker, the process is parked, and
  // when woken the kernel re-dispatches the retry syscall and stores the
  // result in proc.lastSyscallResult.
  blockOn(proc, channel, { retry = null } = {}) {
    proc.waitChannel = channel;
    proc.voluntarySwitches++;
    this.blockedOn.set(proc.pid, { channel, retry });
    this.scheduler.block(proc);
    return { blocked: true, channel };
  }
  _wakeBlocked(predicate) {
    const woken = [];
    for (const [pid, info] of [...this.blockedOn]) {
      if (!predicate(info)) continue;
      const proc = this.processes.get(pid);
      this.blockedOn.delete(pid);
      if (!proc || !proc.isAlive) continue;
      proc.waitChannel = null;
      if (info.retry) {
        const [name, ...args] = info.retry;
        proc.lastSyscallResult = this.syscalls.dispatch(proc, name, ...args);
        // If it blocked again, dispatch re-registered it in blockedOn.
        if (this.blockedOn.has(pid)) continue;
      }
      if (proc.state === PROCESS_STATES.BLOCKED) this.scheduler.wake(proc);
      woken.push(proc);
    }
    return woken;
  }
  wakePipeWaiters() {
    return this._wakeBlocked((info) => info.channel.startsWith('pipe-'));
  }
  wakeWaiters() {
    return this._wakeBlocked((info) => info.channel.startsWith('wait:'));
  }
  wakeSignalWaiters() {
    // Processes blocked in pipes/wait should observe pending signals.
    return this._wakeBlocked(() => true);
  }
  wakeFutexWaiters(waiters) {
    const woken = [];
    for (const waiter of waiters) {
      const proc = this.processes.get(waiter.pid);
      if (!proc || !proc.isAlive) continue;
      if (proc.futexWaiter === waiter) proc.futexWaiter = null;
      proc.waitChannel = null;
      proc.lastSyscallResult = 0;
      if (proc.state === PROCESS_STATES.BLOCKED) this.scheduler.wake(proc);
      woken.push(proc);
    }
    return woken;
  }
  sleepProcess(proc, ticks) {
    proc.waitChannel = `sleep:${ticks}`;
    proc.voluntarySwitches++;
    this.scheduler.sleep(proc, ticks);
    return proc.sched.wakeAt;
  }
  setAlarm(proc, ticks) {
    if (ticks <= 0) { this.alarms.delete(proc.pid); return 0; }
    const previous = this.alarms.get(proc.pid);
    this.alarms.set(proc.pid, this.tickCount + ticks);
    return previous ? Math.max(0, previous - this.tickCount) : 0;
  }
  readFutexWord(proc, address) {
    const bytes = proc.addressSpace.read(address, 4);
    return new DataView(bytes.buffer, bytes.byteOffset).getInt32(0, true);
  }
  writeFutexWord(proc, address, value) {
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setInt32(0, value, true);
    proc.addressSpace.write(address, new Uint8Array(buffer));
    return value;
  }
  syscall(proc, nameOrNumber, ...args) {
    return this.syscalls.dispatch(proc, nameOrNumber, ...args);
  }
  kill(pid, sig) {
    const delivered = this.processes.kill(pid, sig, { sender: this.init });
    this.wakeSignalWaiters();
    return delivered;
  }
  _deliverSignals() {
    for (const proc of this.processes.alive()) {
      if (!proc.signals.hasDeliverable()) continue;
      if (proc.state === PROCESS_STATES.STOPPED
        && !proc.signals.pending.has(SIGNALS.SIGCONT)
        && !proc.signals.pending.has(SIGNALS.SIGKILL)) continue;
      const actions = this.processes.deliverAll(proc);
      for (const action of actions) {
        this.log(`signal ${action.sig} to pid ${proc.pid}: ${action.action}`);
        if (action.action === 'stop') this.scheduler.remove(proc);
        if (action.action === 'continue' && proc.state === PROCESS_STATES.READY
          && !this.scheduler.contains(proc)) this.scheduler.enqueue(proc);
        if (proc.isZombie) {
          this.scheduler.remove(proc);
          this.wakeWaiters();
        }
      }
    }
  }
  _fireAlarms() {
    for (const [pid, at] of [...this.alarms]) {
      if (at <= this.tickCount) {
        this.alarms.delete(pid);
        const proc = this.processes.get(pid);
        if (proc && proc.isAlive) proc.signals.send(SIGNALS.SIGALRM, { senderPid: 0 });
      }
    }
  }
  _expireFutex() {
    const expired = this.futex.advanceTime(1);
    for (const waiter of expired) {
      const proc = this.processes.get(waiter.pid);
      if (!proc || !proc.isAlive) continue;
      proc.futexWaiter = null;
      proc.waitChannel = null;
      proc.lastSyscallResult = -110; // -ETIMEDOUT
      if (proc.state === PROCESS_STATES.BLOCKED) this.scheduler.wake(proc);
    }
    return expired;
  }
  tick() {
    if (this.panicked) return null;
    if (!this.booted) this.boot();
    this.tickCount++;
    this._fireAlarms();
    this._expireFutex();
    this._deliverSignals();
    const proc = this.scheduler.tick();
    if (!proc) return null;
    proc.cpuTicks++;
    if (proc.program && proc.isAlive) {
      let result;
      try {
        result = proc.program(proc, this);
      } catch (err) {
        this.log(`pid ${proc.pid} crashed: ${err.message}`);
        this.exitProcess(proc, 0, { signal: SIGNALS.SIGSEGV, core: true });
        return proc;
      }
      if (result === 'exit') {
        if (proc.isAlive) this.exitProcess(proc, proc.exitCode ?? 0);
      } else if (typeof result === 'number') {
        this.exitProcess(proc, result);
      }
      // 'block'/'yield' are handled by the syscalls the program made.
    }
    this._deliverSignals();
    return proc;
  }
  run(maxTicks = 1000) {
    if (!this.booted) this.boot();
    let ran = 0;
    while (ran < maxTicks && !this.panicked) {
      const before = this.tickCount;
      this.tick();
      ran++;
      const runnable = this.scheduler.runnableCount + (this.scheduler.current ? 1 : 0);
      const sleeping = this.scheduler.sleepers.length;
      const blocked = this.blockedOn.size;
      const aliveNonInit = this.processes.alive().filter((p) => p.pid !== 1).length;
      if (aliveNonInit === 0 && !this.init?.program) break;
      if (runnable === 0 && sleeping === 0 && blocked === 0 && aliveNonInit > 0) {
        // Everything left is stopped/zombie: no progress possible.
        const anyReady = this.processes.alive().some(
          (p) => p.pid !== 1 && p.state !== PROCESS_STATES.STOPPED);
        if (!anyReady) break;
      }
      if (this.tickCount === before) break;
    }
    return { ticks: ran, tickCount: this.tickCount, panicked: this.panicked };
  }
  ps() { return this.processes.ps(); }
  meminfo() {
    const phys = this.physical.stats();
    const lines = [
      `MemTotal:       ${Math.round(phys.totalBytes / 1024)} kB`,
      `MemFree:        ${Math.round(phys.freeBytes / 1024)} kB`,
      `MemUsed:        ${Math.round(phys.usedBytes / 1024)} kB`,
      `Frames:         ${phys.usedFrames}/${phys.totalFrames}`,
      `SharedFrames:   ${phys.sharedFrameCount}`,
      `CowCopies:      ${phys.cowCopies}`,
      `Pressure:       ${phys.pressure}`,
    ];
    return lines.join('\n');
  }
  stats() {
    return {
      tickCount: this.tickCount, booted: this.booted, panicked: this.panicked,
      physical: this.physical.stats(), tlb: this.tlb.stats(),
      scheduler: this.scheduler.stats(), processes: this.processes.stats(),
      futex: this.futex.stats(), syscalls: this.syscalls.stats(),
      blocked: [...this.blockedOn.entries()].map(([pid, info]) => ({ pid, channel: info.channel })),
      consoleBytes: this.consoleOutput.length,
    };
  }
  shutdown() {
    for (const proc of this.processes.alive().filter((p) => p.pid !== 1)) {
      this.exitProcess(proc, 0);
    }
    this.log('shutdown: all user processes exited');
    return this.stats();
  }
}
export function createKernel(options) { return new Kernel(options); }
export { PROT_READ, PROT_WRITE, MAP_PRIVATE, MAP_ANONYMOUS };
