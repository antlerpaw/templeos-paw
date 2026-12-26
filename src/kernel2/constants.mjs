// TempleOS-paw kernel2: shared constants, errno and signal definitions.
export const PAGE_SIZE = 4096;
export const PAGE_SHIFT = 12;
export const PAGE_MASK = ~(PAGE_SIZE - 1);
export const USER_SPACE_START = 0x10000;
export const USER_SPACE_END = 0x800000000000;
export const KERNEL_SPACE_START = 0xffff800000000000;
export const DEFAULT_STACK_TOP = 0x7ffffffff000;
export const DEFAULT_STACK_SIZE = 8 * 1024 * 1024;
export const DEFAULT_MMAP_BASE = 0x700000000000;
export const DEFAULT_HEAP_BASE = 0x600000000000;
export const MAX_PID = 4194304;
export const MAX_FDS = 1024;
export const PIPE_CAPACITY = 65536;
export const PIPE_BUF = 4096;

export const PROT_NONE = 0;
export const PROT_READ = 1;
export const PROT_WRITE = 2;
export const PROT_EXEC = 4;
export const MAP_SHARED = 0x01;
export const MAP_PRIVATE = 0x02;
export const MAP_FIXED = 0x10;
export const MAP_ANONYMOUS = 0x20;
export const MAP_GROWSDOWN = 0x100;
export const MAP_STACK = 0x20000;
export const MAP_FAILED = -1;

export const PTE_PRESENT = 1 << 0;
export const PTE_WRITABLE = 1 << 1;
export const PTE_USER = 1 << 2;
export const PTE_WRITE_THROUGH = 1 << 3;
export const PTE_CACHE_DISABLE = 1 << 4;
export const PTE_ACCESSED = 1 << 5;
export const PTE_DIRTY = 1 << 6;
export const PTE_HUGE = 1 << 7;
export const PTE_GLOBAL = 1 << 8;
export const PTE_COW = 1 << 9;
export const PTE_SHARED = 1 << 10;
export const PTE_SWAPPED = 1 << 11;
export const PTE_FILE = 1 << 12;

export const O_RDONLY = 0;
export const O_WRONLY = 1;
export const O_RDWR = 2;
export const O_CREAT = 0o100;
export const O_EXCL = 0o200;
export const O_TRUNC = 0o1000;
export const O_APPEND = 0o2000;
export const O_NONBLOCK = 0o4000;
export const O_CLOEXEC = 0o2000000;
export const SEEK_SET = 0;
export const SEEK_CUR = 1;
export const SEEK_END = 2;
export const F_DUPFD = 0;
export const F_GETFD = 1;
export const F_SETFD = 2;
export const F_GETFL = 3;
export const F_SETFL = 4;
export const FD_CLOEXEC = 1;
export const POLLIN = 0x1;
export const POLLOUT = 0x4;
export const POLLERR = 0x8;
export const POLLHUP = 0x10;
export const POLLNVAL = 0x20;

export const ERRNO = Object.freeze({
  EPERM: 1, ENOENT: 2, ESRCH: 3, EINTR: 4, EIO: 5, ENXIO: 6, E2BIG: 7,
  ENOEXEC: 8, EBADF: 9, ECHILD: 10, EAGAIN: 11, ENOMEM: 12, EACCES: 13,
  EFAULT: 14, EBUSY: 16, EEXIST: 17, EXDEV: 18, ENODEV: 19, ENOTDIR: 20,
  EISDIR: 21, EINVAL: 22, ENFILE: 23, EMFILE: 24, ENOTTY: 25, EFBIG: 27,
  ENOSPC: 28, ESPIPE: 29, EROFS: 30, EMLINK: 31, EPIPE: 32, ERANGE: 34,
  ENOSYS: 38, ENOTEMPTY: 39, ELOOP: 40, ENAMETOOLONG: 36, EOVERFLOW: 75,
  ETIMEDOUT: 110, ECONNRESET: 104, ENOTCONN: 107,
});
export const ERRNO_NAMES = Object.freeze(Object.fromEntries(
  Object.entries(ERRNO).map(([name, code]) => [code, name]),
));

export class SyscallError extends Error {
  constructor(errnoName, message = '') {
    const code = typeof errnoName === 'number' ? errnoName : ERRNO[errnoName];
    const name = typeof errnoName === 'number' ? (ERRNO_NAMES[errnoName] ?? 'EIO') : errnoName;
    super(message || `${name}: ${strerror(name)}`);
    this.name = 'SyscallError';
    this.errno = code;
    this.errnoName = name;
  }
}
export function fail(errnoName, message) { throw new SyscallError(errnoName, message); }
export function strerror(nameOrCode) {
  const name = typeof nameOrCode === 'number' ? ERRNO_NAMES[nameOrCode] : nameOrCode;
  const table = {
    EPERM: 'Operation not permitted', ENOENT: 'No such file or directory',
    ESRCH: 'No such process', EINTR: 'Interrupted system call',
    EIO: 'Input/output error', ENOEXEC: 'Exec format error',
    EBADF: 'Bad file descriptor', ECHILD: 'No child processes',
    EAGAIN: 'Resource temporarily unavailable', ENOMEM: 'Cannot allocate memory',
    EACCES: 'Permission denied', EFAULT: 'Bad address', EEXIST: 'File exists',
    ENOTDIR: 'Not a directory', EISDIR: 'Is a directory',
    EINVAL: 'Invalid argument', EMFILE: 'Too many open files',
    ENOTTY: 'Inappropriate ioctl for device', ENOSPC: 'No space left on device',
    ESPIPE: 'Illegal seek', EPIPE: 'Broken pipe', ENOSYS: 'Function not implemented',
    ETIMEDOUT: 'Connection timed out', ERANGE: 'Numerical result out of range',
  };
  return table[name] ?? 'Unknown error';
}

export const SIGNALS = Object.freeze({
  SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGILL: 4, SIGTRAP: 5, SIGABRT: 6,
  SIGBUS: 7, SIGFPE: 8, SIGKILL: 9, SIGUSR1: 10, SIGSEGV: 11, SIGUSR2: 12,
  SIGPIPE: 13, SIGALRM: 14, SIGTERM: 15, SIGSTKFLT: 16, SIGCHLD: 17,
  SIGCONT: 18, SIGSTOP: 19, SIGTSTP: 20, SIGTTIN: 21, SIGTTOU: 22,
  SIGURG: 23, SIGXCPU: 24, SIGXFSZ: 25, SIGVTALRM: 26, SIGPROF: 27,
  SIGWINCH: 28, SIGIO: 29, SIGPWR: 30, SIGSYS: 31,
});
export const SIGNAL_NAMES = Object.freeze(Object.fromEntries(
  Object.entries(SIGNALS).map(([name, num]) => [num, name]),
));
export const SIG_DFL = 0;
export const SIG_IGN = 1;
export const SIG_BLOCK = 0;
export const SIG_UNBLOCK = 1;
export const SIG_SETMASK = 2;
export const UNCATCHABLE = new Set([SIGNALS.SIGKILL, SIGNALS.SIGSTOP]);
export const DEFAULT_IGNORE = new Set([SIGNALS.SIGCHLD, SIGNALS.SIGURG, SIGNALS.SIGWINCH]);
export const DEFAULT_STOP = new Set([
  SIGNALS.SIGSTOP, SIGNALS.SIGTSTP, SIGNALS.SIGTTIN, SIGNALS.SIGTTOU,
]);
export const DEFAULT_CORE = new Set([
  SIGNALS.SIGQUIT, SIGNALS.SIGILL, SIGNALS.SIGTRAP, SIGNALS.SIGABRT,
  SIGNALS.SIGBUS, SIGNALS.SIGFPE, SIGNALS.SIGSEGV, SIGNALS.SIGSYS,
  SIGNALS.SIGXCPU, SIGNALS.SIGXFSZ,
]);
export function signalNumber(sig) {
  if (typeof sig === 'number') {
    if (!SIGNAL_NAMES[sig] && !(sig >= 32 && sig <= 64)) fail('EINVAL', `bad signal ${sig}`);
    return sig;
  }
  const key = String(sig).toUpperCase().startsWith('SIG') ? String(sig).toUpperCase() : `SIG${String(sig).toUpperCase()}`;
  if (!(key in SIGNALS)) fail('EINVAL', `bad signal ${sig}`);
  return SIGNALS[key];
}
export function signalName(sig) { return SIGNAL_NAMES[sig] ?? `SIGRT${sig - 32}`; }
export function defaultSignalAction(sig) {
  if (DEFAULT_IGNORE.has(sig)) return 'ignore';
  if (DEFAULT_STOP.has(sig)) return 'stop';
  if (sig === SIGNALS.SIGCONT) return 'continue';
  if (DEFAULT_CORE.has(sig)) return 'core';
  return 'terminate';
}

export const PROCESS_STATES = Object.freeze({
  NEW: 'new', READY: 'ready', RUNNING: 'running', BLOCKED: 'blocked',
  STOPPED: 'stopped', ZOMBIE: 'zombie', DEAD: 'dead',
});
export const WAIT_WNOHANG = 1;
export const WAIT_WUNTRACED = 2;
export const WAIT_WCONTINUED = 8;
export const CLONE_VM = 0x100;
export const CLONE_FS = 0x200;
export const CLONE_FILES = 0x400;
export const CLONE_SIGHAND = 0x800;
export const CLONE_THREAD = 0x10000;

export const FUTEX_WAIT = 0;
export const FUTEX_WAKE = 1;
export const FUTEX_REQUEUE = 3;
export const FUTEX_WAIT_BITSET = 9;
export const FUTEX_WAKE_BITSET = 10;
export const FUTEX_PRIVATE_FLAG = 128;

export const SYS = Object.freeze({
  read: 0, write: 1, open: 2, close: 3, stat: 4, fstat: 5, lseek: 8,
  mmap: 9, mprotect: 10, munmap: 11, brk: 12, rt_sigaction: 13,
  rt_sigprocmask: 14, ioctl: 16, access: 21, pipe: 22, sched_yield: 24,
  dup: 32, dup2: 33, nanosleep: 35, getpid: 39, fork: 57, execve: 59,
  exit: 60, wait4: 61, kill: 62, uname: 63, fcntl: 72, getcwd: 79,
  chdir: 80, getuid: 102, getgid: 104, setuid: 105, getppid: 110,
  getpgrp: 111, setsid: 112, geteuid: 107, getegid: 108, futex: 202,
  clock_gettime: 228, exit_group: 231, waitid: 247, pipe2: 293, dup3: 292,
  gettid: 186, tgkill: 234, poll: 7,
});
export const SYS_NAMES = Object.freeze(Object.fromEntries(
  Object.entries(SYS).map(([name, num]) => [num, name]),
));

export function alignDown(value, alignment = PAGE_SIZE) {
  return Math.floor(value / alignment) * alignment;
}
export function alignUp(value, alignment = PAGE_SIZE) {
  return Math.ceil(value / alignment) * alignment;
}
export function isPageAligned(value) { return value % PAGE_SIZE === 0; }
export function pageOffset(address) { return address % PAGE_SIZE; }
export function pageNumber(address) { return Math.floor(address / PAGE_SIZE); }
export function protToString(prot) {
  return `${prot & PROT_READ ? 'r' : '-'}${prot & PROT_WRITE ? 'w' : '-'}${prot & PROT_EXEC ? 'x' : '-'}`;
}
export function protFromString(text) {
  let prot = PROT_NONE;
  for (const ch of String(text)) {
    if (ch === 'r') prot |= PROT_READ;
    else if (ch === 'w') prot |= PROT_WRITE;
    else if (ch === 'x') prot |= PROT_EXEC;
    else if (ch !== '-') fail('EINVAL', `bad protection character ${ch}`);
  }
  return prot;
}
export function clamp(value, lo, hi) { return Math.min(hi, Math.max(lo, value)); }
export function checkRange(value, lo, hi, what = 'value') {
  if (!Number.isFinite(value) || value < lo || value > hi) fail('EINVAL', `${what} out of range`);
  return value;
}
