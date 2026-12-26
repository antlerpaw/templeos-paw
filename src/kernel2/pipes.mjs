// Pipes (ring buffer, EOF/EPIPE semantics) and per-process FD tables.
import {
  PIPE_CAPACITY, PIPE_BUF, O_RDONLY, O_WRONLY, O_RDWR, O_NONBLOCK,
  O_APPEND, O_CLOEXEC, FD_CLOEXEC, POLLIN, POLLOUT, POLLERR, POLLHUP,
  POLLNVAL, MAX_FDS, SEEK_SET, SEEK_CUR, SEEK_END, fail,
} from './constants.mjs';

let nextPipeId = 1;
let nextFileId = 1;

export class Pipe {
  constructor({ capacity = PIPE_CAPACITY } = {}) {
    if (!Number.isInteger(capacity) || capacity <= 0) fail('EINVAL', 'pipe capacity');
    this.id = nextPipeId++;
    this.capacity = capacity;
    this.buffer = new Uint8Array(capacity);
    this.head = 0; // read position
    this.tail = 0; // write position
    this.size = 0;
    this.readers = 0;
    this.writers = 0;
    this.bytesRead = 0;
    this.bytesWritten = 0;
    this.readWaits = 0;
    this.writeWaits = 0;
  }
  get freeSpace() { return this.capacity - this.size; }
  get empty() { return this.size === 0; }
  get full() { return this.size === this.capacity; }
  openRead() { this.readers++; return this; }
  openWrite() { this.writers++; return this; }
  closeRead() { if (this.readers > 0) this.readers--; }
  closeWrite() { if (this.writers > 0) this.writers--; }
  write(data) {
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    if (this.readers === 0) fail('EPIPE', 'write to pipe with no readers');
    if (bytes.length === 0) return 0;
    if (this.full) { this.writeWaits++; return -1; } // would block
    // Writes of <= PIPE_BUF are atomic: all or would-block.
    if (bytes.length <= PIPE_BUF && this.freeSpace < bytes.length) {
      this.writeWaits++;
      return -1;
    }
    const count = Math.min(bytes.length, this.freeSpace);
    for (let i = 0; i < count; i++) {
      this.buffer[this.tail] = bytes[i];
      this.tail = (this.tail + 1) % this.capacity;
    }
    this.size += count;
    this.bytesWritten += count;
    return count;
  }
  read(length) {
    if (!Number.isInteger(length) || length < 0) fail('EINVAL', 'pipe read length');
    if (length === 0) return new Uint8Array(0);
    if (this.empty) {
      if (this.writers === 0) return new Uint8Array(0); // EOF
      this.readWaits++;
      return null; // would block
    }
    const count = Math.min(length, this.size);
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = this.buffer[this.head];
      this.head = (this.head + 1) % this.capacity;
    }
    this.size -= count;
    this.bytesRead += count;
    return out;
  }
  peek(length = this.size) {
    const count = Math.min(length, this.size);
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) out[i] = this.buffer[(this.head + i) % this.capacity];
    return out;
  }
  poll(events = POLLIN | POLLOUT) {
    let revents = 0;
    if ((events & POLLIN) && (!this.empty || this.writers === 0)) revents |= POLLIN;
    if ((events & POLLOUT) && !this.full && this.readers > 0) revents |= POLLOUT;
    if (this.writers === 0 && this.empty) revents |= POLLHUP;
    if (this.readers === 0) revents |= POLLERR;
    return revents;
  }
  stats() {
    return {
      id: this.id, capacity: this.capacity, size: this.size,
      freeSpace: this.freeSpace, readers: this.readers, writers: this.writers,
      bytesRead: this.bytesRead, bytesWritten: this.bytesWritten,
      readWaits: this.readWaits, writeWaits: this.writeWaits,
    };
  }
}

export class OpenFile {
  constructor({ kind, pipe = null, path = '', flags = O_RDONLY, data = null,
    onWrite = null, inode = null } = {}) {
    this.id = nextFileId++;
    this.kind = kind; // 'pipe-read' | 'pipe-write' | 'file' | 'console' | 'null' | 'zero'
    this.pipe = pipe;
    this.path = path;
    this.flags = flags;
    this.data = data; // Uint8Array for regular files (shared, mutable via write)
    this.offset = 0;
    this.refs = 1;
    this.onWrite = onWrite;
    this.inode = inode;
    if (pipe && kind === 'pipe-read') pipe.openRead();
    if (pipe && kind === 'pipe-write') pipe.openWrite();
  }
  get accessMode() { return this.flags & 3; }
  get readable() {
    return this.kind === 'pipe-read' || this.kind === 'zero'
      || (this.accessMode === O_RDONLY || this.accessMode === O_RDWR);
  }
  get writable() {
    return this.kind === 'pipe-write' || this.kind === 'console' || this.kind === 'null'
      || this.accessMode === O_WRONLY || this.accessMode === O_RDWR;
  }
  get nonBlocking() { return Boolean(this.flags & O_NONBLOCK); }
  ref() { this.refs++; return this; }
  unref() {
    this.refs--;
    if (this.refs > 0) return false;
    if (this.pipe && this.kind === 'pipe-read') this.pipe.closeRead();
    if (this.pipe && this.kind === 'pipe-write') this.pipe.closeWrite();
    return true;
  }
  read(length) {
    if (!this.readable) fail('EBADF', 'fd not open for reading');
    if (this.kind === 'pipe-read') {
      const out = this.pipe.read(length);
      if (out === null) {
        if (this.nonBlocking) fail('EAGAIN', 'pipe read would block');
        return null; // caller (kernel) blocks the process
      }
      return out;
    }
    if (this.kind === 'null') return new Uint8Array(0);
    if (this.kind === 'zero') return new Uint8Array(length);
    if (this.kind === 'console') return new Uint8Array(0);
    if (this.kind === 'file') {
      const data = this.inode ? this.inode.data : this.data;
      if (!data || this.offset >= data.length) return new Uint8Array(0);
      const out = data.slice(this.offset, this.offset + length);
      this.offset += out.length;
      return out;
    }
    fail('EBADF', `cannot read ${this.kind}`);
  }
  write(data) {
    if (!this.writable) fail('EBADF', 'fd not open for writing');
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    if (this.kind === 'pipe-write') {
      const written = this.pipe.write(bytes);
      if (written < 0) {
        if (this.nonBlocking) fail('EAGAIN', 'pipe write would block');
        return null;
      }
      return written;
    }
    if (this.kind === 'null' || this.kind === 'zero') return bytes.length;
    if (this.kind === 'console') {
      if (this.onWrite) this.onWrite(bytes);
      return bytes.length;
    }
    if (this.kind === 'file') {
      if (this.flags & O_APPEND) {
        const current = this.inode ? this.inode.data : this.data;
        this.offset = current ? current.length : 0;
      }
      const needed = this.offset + bytes.length;
      let data = this.inode ? this.inode.data : this.data;
      if (!data) data = new Uint8Array(0);
      if (needed > data.length) {
        const grown = new Uint8Array(needed);
        grown.set(data);
        data = grown;
      } else {
        data = data.slice();
      }
      data.set(bytes, this.offset);
      if (this.inode) this.inode.data = data; else this.data = data;
      this.offset = needed;
      return bytes.length;
    }
    fail('EBADF', `cannot write ${this.kind}`);
  }
  seek(offset, whence = SEEK_SET) {
    if (this.kind !== 'file') fail('ESPIPE', 'cannot seek this fd');
    const size = (this.inode ? this.inode.data : this.data)?.length ?? 0;
    let next;
    if (whence === SEEK_SET) next = offset;
    else if (whence === SEEK_CUR) next = this.offset + offset;
    else if (whence === SEEK_END) next = size + offset;
    else fail('EINVAL', 'bad whence');
    if (next < 0) fail('EINVAL', 'negative file position');
    this.offset = next;
    return next;
  }
  poll(events) {
    if (this.kind === 'pipe-read') return this.pipe.poll(events & POLLIN) | (this.pipe.writers === 0 && this.pipe.empty ? POLLHUP : 0);
    if (this.kind === 'pipe-write') return this.pipe.poll(events & POLLOUT);
    let revents = 0;
    if (events & POLLIN) revents |= POLLIN;
    if (events & POLLOUT) revents |= POLLOUT;
    return revents;
  }
  describe() {
    return { id: this.id, kind: this.kind, path: this.path, flags: this.flags,
      offset: this.offset, refs: this.refs };
  }
}

export class FileDescriptorTable {
  constructor({ maxFds = MAX_FDS } = {}) {
    this.maxFds = maxFds;
    this.entries = new Map(); // fd -> {file: OpenFile, cloexec: bool}
  }
  get size() { return this.entries.size; }
  _allocFd(minimum = 0) {
    for (let fd = minimum; fd < this.maxFds; fd++) {
      if (!this.entries.has(fd)) return fd;
    }
    fail('EMFILE', 'too many open files');
  }
  install(file, { fd = null, cloexec = false } = {}) {
    const target = fd === null ? this._allocFd() : fd;
    if (target < 0 || target >= this.maxFds) fail('EBADF', 'fd out of range');
    const existing = this.entries.get(target);
    if (existing) existing.file.unref();
    this.entries.set(target, { file, cloexec });
    return target;
  }
  get(fd) {
    const entry = this.entries.get(fd);
    if (!entry) fail('EBADF', `bad fd ${fd}`);
    return entry.file;
  }
  has(fd) { return this.entries.has(fd); }
  entry(fd) { return this.entries.get(fd) ?? null; }
  close(fd) {
    const entry = this.entries.get(fd);
    if (!entry) fail('EBADF', `close bad fd ${fd}`);
    this.entries.delete(fd);
    entry.file.unref();
    return 0;
  }
  dup(fd, { minimum = 0, cloexec = false } = {}) {
    const file = this.get(fd);
    const target = this._allocFd(minimum);
    file.ref();
    this.entries.set(target, { file, cloexec });
    return target;
  }
  dup2(oldFd, newFd, { cloexec = false } = {}) {
    if (oldFd === newFd) { this.get(oldFd); return newFd; }
    const file = this.get(oldFd);
    if (newFd < 0 || newFd >= this.maxFds) fail('EBADF', 'dup2 target');
    const existing = this.entries.get(newFd);
    if (existing) existing.file.unref();
    file.ref();
    this.entries.set(newFd, { file, cloexec });
    return newFd;
  }
  setCloexec(fd, value) {
    const entry = this.entries.get(fd);
    if (!entry) fail('EBADF', `bad fd ${fd}`);
    entry.cloexec = Boolean(value);
  }
  getCloexec(fd) {
    const entry = this.entries.get(fd);
    if (!entry) fail('EBADF', `bad fd ${fd}`);
    return entry.cloexec ? FD_CLOEXEC : 0;
  }
  closeOnExec() {
    const closed = [];
    for (const [fd, entry] of [...this.entries]) {
      if (entry.cloexec) { this.close(fd); closed.push(fd); }
    }
    return closed;
  }
  closeAll() {
    const fds = [...this.entries.keys()];
    for (const fd of fds) this.close(fd);
    return fds;
  }
  fork() {
    const copy = new FileDescriptorTable({ maxFds: this.maxFds });
    for (const [fd, entry] of this.entries) {
      entry.file.ref();
      copy.entries.set(fd, { file: entry.file, cloexec: entry.cloexec });
    }
    return copy;
  }
  list() {
    return [...this.entries.entries()].sort((a, b) => a[0] - b[0])
      .map(([fd, entry]) => ({ fd, cloexec: entry.cloexec, ...entry.file.describe() }));
  }
  poll(fds) {
    return fds.map(({ fd, events = POLLIN | POLLOUT }) => {
      const entry = this.entries.get(fd);
      if (!entry) return { fd, events, revents: POLLNVAL };
      return { fd, events, revents: entry.file.poll(events) };
    });
  }
}

export function createPipePair({ capacity = PIPE_CAPACITY, nonBlocking = false, cloexec = false } = {}) {
  const pipe = new Pipe({ capacity });
  const flags = (nonBlocking ? O_NONBLOCK : 0) | (cloexec ? O_CLOEXEC : 0);
  const readEnd = new OpenFile({ kind: 'pipe-read', pipe, flags: O_RDONLY | flags });
  const writeEnd = new OpenFile({ kind: 'pipe-write', pipe, flags: O_WRONLY | flags });
  return { pipe, readEnd, writeEnd };
}
export function makeStdio({ onWrite = null } = {}) {
  const table = new FileDescriptorTable();
  table.install(new OpenFile({ kind: 'console', path: '/dev/console', flags: O_RDONLY }));
  table.install(new OpenFile({ kind: 'console', path: '/dev/console', flags: O_WRONLY, onWrite }));
  table.install(new OpenFile({ kind: 'console', path: '/dev/console', flags: O_WRONLY, onWrite }));
  return table;
}
