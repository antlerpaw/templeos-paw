// Syscall dispatch table and implementations, bound to a Kernel instance.
import {
  SYS, SYS_NAMES, SyscallError, ERRNO, PROT_READ, PROT_WRITE, MAP_PRIVATE,
  MAP_ANONYMOUS, O_RDONLY, O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND,
  O_NONBLOCK, O_CLOEXEC, F_DUPFD, F_GETFD, F_SETFD, F_GETFL, F_SETFL,
  FD_CLOEXEC, FUTEX_WAIT, FUTEX_WAKE, FUTEX_REQUEUE, FUTEX_WAIT_BITSET,
  FUTEX_WAKE_BITSET, FUTEX_PRIVATE_FLAG, PROCESS_STATES, fail, signalNumber,
} from './constants.mjs';
import { createPipePair, OpenFile } from './pipes.mjs';
import { buildElf } from './elf.mjs';

export class SyscallDispatcher {
  constructor() {
    this.table = new Map(); // number -> {name, handler}
    this.counts = new Map();
    this.trace = [];
    this.tracing = false;
    this.traceLimit = 1000;
    this.totalCalls = 0;
    this.totalErrors = 0;
  }
  register(number, name, handler) {
    if (this.table.has(number)) fail('EEXIST', `syscall ${number} already registered`);
    this.table.set(number, { name, handler });
    return this;
  }
  registerByName(name, handler) {
    if (!(name in SYS)) fail('EINVAL', `unknown syscall name ${name}`);
    return this.register(SYS[name], name, handler);
  }
  has(numberOrName) {
    const num = typeof numberOrName === 'string' ? SYS[numberOrName] : numberOrName;
    return this.table.has(num);
  }
  names() { return [...this.table.values()].map((e) => e.name).sort(); }
  dispatch(proc, numberOrName, ...args) {
    const num = typeof numberOrName === 'string' ? SYS[numberOrName] : numberOrName;
    const entry = num !== undefined ? this.table.get(num) : undefined;
    this.totalCalls++;
    if (proc) proc.syscallCount++;
    if (!entry) {
      this.totalErrors++;
      const result = -ERRNO.ENOSYS;
      this._trace(proc, numberOrName, args, result);
      return result;
    }
    this.counts.set(entry.name, (this.counts.get(entry.name) ?? 0) + 1);
    try {
      const result = entry.handler(proc, ...args);
      this._trace(proc, entry.name, args, result);
      return result;
    } catch (err) {
      if (err instanceof SyscallError) {
        this.totalErrors++;
        const result = -err.errno;
        this._trace(proc, entry.name, args, result);
        return result;
      }
      throw err;
    }
  }
  _trace(proc, name, args, result) {
    if (!this.tracing) return;
    this.trace.push({
      pid: proc ? proc.pid : 0, name: String(name),
      args: args.map((a) => (a instanceof Uint8Array ? `<${a.length} bytes>` : a)),
      result: result instanceof Uint8Array ? `<${result.length} bytes>` : result,
    });
    if (this.trace.length > this.traceLimit) this.trace.splice(0, this.trace.length - this.traceLimit);
  }
  formatTrace() {
    return this.trace.map((t) => `${t.pid} ${t.name}(${t.args.join(', ')}) = ${t.result}`).join('\n');
  }
  stats() {
    return {
      registered: this.table.size, totalCalls: this.totalCalls,
      totalErrors: this.totalErrors,
      byName: Object.fromEntries([...this.counts.entries()].sort((a, b) => b[1] - a[1])),
    };
  }
}

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (Array.isArray(data)) return new Uint8Array(data);
  fail('EINVAL', 'expected bytes or string');
}

// Build the standard syscall table. `kernel` provides processes, scheduler,
// futex table, a tiny in-memory filesystem map, and blocking helpers.
export function createSyscallTable(kernel) {
  const d = new SyscallDispatcher();
  const reg = (name, handler) => d.registerByName(name, handler);

  reg('read', (proc, fd, length) => {
    if (!Number.isInteger(length) || length < 0) fail('EINVAL', 'read count');
    const file = proc.fdTable.get(fd);
    const out = file.read(length);
    if (out === null) return kernel.blockOn(proc, `pipe-read:${fd}`, { retry: ['read', fd, length] });
    return out;
  });
  reg('write', (proc, fd, data) => {
    const file = proc.fdTable.get(fd);
    const bytes = toBytes(data);
    const written = file.write(bytes);
    if (written === null) return kernel.blockOn(proc, `pipe-write:${fd}`, { retry: ['write', fd, bytes] });
    // Wake anyone blocked reading/writing pipes: cheap global wakeup, they re-check.
    kernel.wakePipeWaiters();
    return written;
  });
  reg('open', (proc, path, flags = O_RDONLY) => {
    if (typeof path !== 'string' || path.length === 0) fail('EINVAL', 'open path');
    if (path === '/dev/null') {
      return proc.fdTable.install(new OpenFile({ kind: 'null', path, flags }),
        { cloexec: Boolean(flags & O_CLOEXEC) });
    }
    if (path === '/dev/zero') {
      return proc.fdTable.install(new OpenFile({ kind: 'zero', path, flags }),
        { cloexec: Boolean(flags & O_CLOEXEC) });
    }
    if (path === '/dev/console' || path === '/dev/tty') {
      return proc.fdTable.install(new OpenFile({
        kind: 'console', path, flags, onWrite: kernel.onConsoleWrite,
      }), { cloexec: Boolean(flags & O_CLOEXEC) });
    }
    const resolved = kernel.resolvePath(proc, path);
    let inode = kernel.files.get(resolved);
    if (!inode) {
      if (!(flags & O_CREAT)) fail('ENOENT', `no such file ${resolved}`);
      inode = { path: resolved, data: new Uint8Array(0), mode: 0o644, uid: proc.euid, gid: proc.egid };
      kernel.files.set(resolved, inode);
    }
    if (inode.isDirectory) fail('EISDIR', resolved);
    if (flags & O_TRUNC) {
      if ((flags & 3) === O_RDONLY) fail('EINVAL', 'O_TRUNC with O_RDONLY');
      inode.data = new Uint8Array(0);
    }
    const file = new OpenFile({ kind: 'file', path: resolved, flags, inode });
    if (flags & O_APPEND) file.offset = inode.data.length;
    return proc.fdTable.install(file, { cloexec: Boolean(flags & O_CLOEXEC) });
  });
  reg('close', (proc, fd) => {
    const result = proc.fdTable.close(fd);
    kernel.wakePipeWaiters();
    return result;
  });
  reg('lseek', (proc, fd, offset, whence = 0) => proc.fdTable.get(fd).seek(offset, whence));
  reg('fstat', (proc, fd) => {
    const file = proc.fdTable.get(fd);
    const size = file.kind === 'file'
      ? (file.inode ? file.inode.data.length : file.data?.length ?? 0)
      : file.kind.startsWith('pipe') ? file.pipe.size : 0;
    return {
      size, mode: file.kind === 'file' ? 0o100644 : file.kind.startsWith('pipe') ? 0o10644 : 0o20666,
      kind: file.kind, offset: file.offset,
    };
  });
  reg('stat', (proc, path) => {
    const resolved = kernel.resolvePath(proc, path);
    const inode = kernel.files.get(resolved);
    if (!inode) fail('ENOENT', resolved);
    return { size: inode.data.length, mode: inode.isDirectory ? 0o40755 : 0o100644, path: resolved };
  });
  reg('access', (proc, path) => {
    const resolved = kernel.resolvePath(proc, path);
    if (resolved.startsWith('/dev/')) return 0;
    if (!kernel.files.has(resolved)) fail('ENOENT', resolved);
    return 0;
  });
  reg('pipe', (proc) => kernel.pipeSyscall(proc, {}));
  reg('pipe2', (proc, flags = 0) => kernel.pipeSyscall(proc, {
    nonBlocking: Boolean(flags & O_NONBLOCK), cloexec: Boolean(flags & O_CLOEXEC),
  }));
  reg('dup', (proc, fd) => proc.fdTable.dup(fd));
  reg('dup2', (proc, oldFd, newFd) => proc.fdTable.dup2(oldFd, newFd));
  reg('dup3', (proc, oldFd, newFd, flags = 0) => {
    if (oldFd === newFd) fail('EINVAL', 'dup3 same fd');
    return proc.fdTable.dup2(oldFd, newFd, { cloexec: Boolean(flags & O_CLOEXEC) });
  });
  reg('fcntl', (proc, fd, cmd, arg = 0) => {
    const file = proc.fdTable.get(fd);
    if (cmd === F_DUPFD) return proc.fdTable.dup(fd, { minimum: arg });
    if (cmd === F_GETFD) return proc.fdTable.getCloexec(fd);
    if (cmd === F_SETFD) { proc.fdTable.setCloexec(fd, arg & FD_CLOEXEC); return 0; }
    if (cmd === F_GETFL) return file.flags;
    if (cmd === F_SETFL) {
      file.flags = (file.flags & ~O_NONBLOCK) | (arg & O_NONBLOCK);
      return 0;
    }
    fail('EINVAL', `fcntl cmd ${cmd}`);
  });
  reg('poll', (proc, fds) => {
    if (!Array.isArray(fds)) fail('EINVAL', 'poll fds');
    const results = proc.fdTable.poll(fds);
    return { ready: results.filter((r) => r.revents !== 0).length, results };
  });
  reg('ioctl', () => fail('ENOTTY', 'no ioctls in kernel2 sim'));

  reg('mmap', (proc, address, length, prot = PROT_READ | PROT_WRITE,
    flags = MAP_PRIVATE | MAP_ANONYMOUS, fd = -1, offset = 0) => {
    let file = null;
    if (fd >= 0) {
      const open = proc.fdTable.get(fd);
      if (open.kind !== 'file') fail('ENODEV', 'mmap of non-file');
      file = open.inode ? open.inode.data : open.data;
    }
    return proc.addressSpace.mmap({
      length, prot, flags, address: address || 0, file, fileOffset: offset,
      name: fd >= 0 ? 'file-map' : '',
    });
  });
  reg('munmap', (proc, address, length) => {
    proc.addressSpace.munmap(address, length);
    return 0;
  });
  reg('mprotect', (proc, address, length, prot) => proc.addressSpace.mprotect(address, length, prot));
  reg('brk', (proc, address = null) => proc.addressSpace.brk(address));

  reg('getpid', (proc) => proc.pid);
  reg('gettid', (proc) => proc.tid);
  reg('getppid', (proc) => proc.ppid);
  reg('getpgrp', (proc) => proc.pgid);
  reg('setsid', (proc) => kernel.processes.setsid(proc));
  reg('getuid', (proc) => proc.uid);
  reg('geteuid', (proc) => proc.euid);
  reg('getgid', (proc) => proc.gid);
  reg('getegid', (proc) => proc.egid);
  reg('setuid', (proc, uid) => {
    if (proc.euid !== 0 && uid !== proc.uid && uid !== proc.suid) fail('EPERM', 'setuid');
    if (proc.euid === 0) { proc.uid = uid; proc.suid = uid; }
    proc.euid = uid;
    return 0;
  });
  reg('fork', (proc) => {
    const child = kernel.forkProcess(proc);
    proc.forkReturn = child.pid;
    proc.justForked = false;
    return child.pid;
  });
  reg('execve', (proc, path, argv = [], envp = []) => {
    const resolved = kernel.resolvePath(proc, path);
    const inode = kernel.files.get(resolved);
    if (!inode) fail('ENOENT', resolved);
    kernel.execProcess(proc, inode.data, { argv, envp, name: resolved.split('/').pop() });
    return 0; // in reality execve never returns on success
  });
  reg('exit', (proc, code = 0) => { kernel.exitProcess(proc, code); return 0; });
  reg('exit_group', (proc, code = 0) => { kernel.exitProcess(proc, code); return 0; });
  reg('wait4', (proc, pid = -1, options = 0) => {
    const result = kernel.processes.waitpid(proc, pid, { options });
    if (result === null) return kernel.blockOn(proc, `wait:${pid}`, { retry: ['wait4', pid, options] });
    return result;
  });
  reg('kill', (proc, pid, sig) => {
    kernel.processes.kill(pid, sig, { sender: proc });
    kernel.wakeSignalWaiters();
    return 0;
  });
  reg('tgkill', (proc, tgid, tid, sig) => {
    const target = kernel.processes.mustGet(tgid);
    if (target.tid !== tid) fail('ESRCH', 'no such thread');
    target.signals.send(signalNumber(sig), { senderPid: proc.pid });
    return 0;
  });
  reg('rt_sigaction', (proc, sig, handler) => {
    const previous = proc.signals.setHandler(sig, handler);
    return typeof previous === 'function' ? 'handler' : previous;
  });
  reg('rt_sigprocmask', (proc, how, signals = []) => {
    const previous = proc.signals.setMask(how, signals);
    return [...previous];
  });
  reg('sched_yield', (proc) => { kernel.scheduler.yield(proc); proc.voluntarySwitches++; return 0; });
  reg('nanosleep', (proc, ticks) => {
    if (!Number.isInteger(ticks) || ticks < 0) fail('EINVAL', 'nanosleep ticks');
    if (ticks === 0) return 0;
    kernel.sleepProcess(proc, ticks);
    return 0;
  });
  reg('clock_gettime', () => ({
    sec: Math.floor(kernel.tickCount / 1000),
    nsec: (kernel.tickCount % 1000) * 1_000_000,
    ticks: kernel.tickCount,
  }));
  reg('uname', () => ({
    sysname: 'TempleOS-paw', nodename: 'pawbox', release: '9.0-kernel2',
    version: 'run9 MLFQ/COW/futex', machine: 'x86_64',
  }));
  reg('getcwd', (proc) => proc.cwd);
  reg('chdir', (proc, path) => {
    const resolved = kernel.resolvePath(proc, path);
    const inode = kernel.files.get(resolved);
    if (resolved !== '/' && !inode) fail('ENOENT', resolved);
    if (inode && !inode.isDirectory) fail('ENOTDIR', resolved);
    proc.cwd = resolved;
    return 0;
  });
  reg('futex', (proc, address, op, value, timeoutTicks = null, address2 = 0, value3 = 0) => {
    const privateFlag = op & FUTEX_PRIVATE_FLAG;
    const cmd = op & ~FUTEX_PRIVATE_FLAG;
    const shared = !privateFlag;
    const pid = proc.pid;
    if (cmd === FUTEX_WAIT || cmd === FUTEX_WAIT_BITSET) {
      const bitset = cmd === FUTEX_WAIT_BITSET ? value3 : 0xffffffff;
      const current = kernel.readFutexWord(proc, address);
      const result = kernel.futex.wait(address, value, current,
        { pid, shared, bitset, timeoutTicks });
      if (result.status === 'eagain') fail('EAGAIN', 'futex value changed');
      proc.waitChannel = `futex:${address}`;
      proc.futexWaiter = result.waiter;
      kernel.scheduler.block(proc);
      return { status: 'waiting', waiterId: result.waiter.id };
    }
    if (cmd === FUTEX_WAKE || cmd === FUTEX_WAKE_BITSET) {
      const bitset = cmd === FUTEX_WAKE_BITSET ? value3 : 0xffffffff;
      const { woken, count } = kernel.futex.wake(address, value, { pid, shared, bitset });
      kernel.wakeFutexWaiters(woken);
      return count;
    }
    if (cmd === FUTEX_REQUEUE) {
      const result = kernel.futex.requeue(address, address2,
        { wakeCount: value, requeueCount: timeoutTicks ?? Infinity, pid, shared });
      kernel.wakeFutexWaiters(result.woken);
      return result.wokenCount;
    }
    fail('ENOSYS', `futex op ${cmd}`);
  });

  return d;
}

export function installDemoProgram(kernel, path = '/bin/paw') {
  const elf = buildElf({
    entry: 0x400100,
    segments: [
      { vaddr: 0x400000, data: new TextEncoder().encode('paw text segment'), memSize: 4096, pflags: 5 },
      { vaddr: 0x402000, data: new TextEncoder().encode('paw data'), memSize: 8192, pflags: 6 },
    ],
  });
  kernel.files.set(path, { path, data: elf, mode: 0o755, uid: 0, gid: 0 });
  return elf;
}
export { SYS, SYS_NAMES, PROCESS_STATES };
