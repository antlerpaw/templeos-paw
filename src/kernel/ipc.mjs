// Inter-process communication: bounded byte pipes, POSIX-ish signals with
// masking and handlers, and typed priority message queues.
import { kerr, assertInteger, assertOneOf } from "./errors.mjs";
import { toBytes, bytesToString, bytesToBase64, base64ToBytes } from "./checksum.mjs";
// --- signals -----------------------------------------------------------------
export const SIGNALS = Object.freeze({
  SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGILL: 4, SIGTRAP: 5, SIGABRT: 6,
  SIGBUS: 7, SIGFPE: 8, SIGKILL: 9, SIGUSR1: 10, SIGSEGV: 11, SIGUSR2: 12,
  SIGPIPE: 13, SIGALRM: 14, SIGTERM: 15, SIGCHLD: 17, SIGCONT: 18,
  SIGSTOP: 19, SIGTSTP: 20, SIGWINCH: 28,
});
export const SIGNAL_DEFAULTS = Object.freeze({
  SIGHUP: "terminate", SIGINT: "terminate", SIGQUIT: "terminate",
  SIGILL: "terminate", SIGTRAP: "terminate", SIGABRT: "terminate",
  SIGBUS: "terminate", SIGFPE: "terminate", SIGKILL: "terminate",
  SIGUSR1: "terminate", SIGSEGV: "terminate", SIGUSR2: "terminate",
  SIGPIPE: "terminate", SIGALRM: "terminate", SIGTERM: "terminate",
  SIGCHLD: "ignore", SIGCONT: "continue", SIGSTOP: "stop",
  SIGTSTP: "stop", SIGWINCH: "ignore",
});
const UNCATCHABLE = new Set(["SIGKILL", "SIGSTOP"]);
export function signalName(sig) {
  if (typeof sig === "string") {
    const name = sig.toUpperCase().startsWith("SIG") ? sig.toUpperCase() : `SIG${sig.toUpperCase()}`;
    if (!(name in SIGNALS)) throw kerr("EINVAL", `unknown signal ${sig}`);
    return name;
  }
  assertInteger(sig, "signal");
  for (const [name, num] of Object.entries(SIGNALS)) if (num === sig) return name;
  throw kerr("EINVAL", `unknown signal number ${sig}`);
}
export class SignalCenter {
  constructor() {
    this.perProcess = new Map(); // pid -> {handlers, masked, pending[]}
    this.delivered = 0;
    this.sent = 0;
    this.history = [];
  }
  _entry(pid) {
    assertInteger(pid, "pid", { min: 1 });
    if (!this.perProcess.has(pid)) {
      this.perProcess.set(pid, { handlers: new Map(), masked: new Set(), pending: [] });
    }
    return this.perProcess.get(pid);
  }
  register(pid) { this._entry(pid); return pid; }
  unregister(pid) { this.perProcess.delete(pid); return true; }
  onSignal(pid, sig, handler) {
    const name = signalName(sig);
    if (UNCATCHABLE.has(name)) throw kerr("EINVAL", `${name} cannot be caught or ignored`);
    const entry = this._entry(pid);
    if (handler === "ignore" || handler === "default") entry.handlers.set(name, handler);
    else if (typeof handler === "function") entry.handlers.set(name, handler);
    else throw kerr("EINVAL", "handler must be a function, 'ignore' or 'default'");
    return { pid, signal: name, disposition: typeof handler === "function" ? "handler" : handler };
  }
  mask(pid, sig) {
    const name = signalName(sig);
    if (UNCATCHABLE.has(name)) throw kerr("EINVAL", `${name} cannot be masked`);
    this._entry(pid).masked.add(name);
    return [...this._entry(pid).masked];
  }
  unmask(pid, sig) {
    const name = signalName(sig);
    const entry = this._entry(pid);
    entry.masked.delete(name);
    return this.deliverPending(pid);
  }
  isMasked(pid, sig) { return this._entry(pid).masked.has(signalName(sig)); }
  pending(pid) { return this._entry(pid).pending.map((p) => ({ ...p })); }
  // Queue a signal. Returns the action the kernel should take right away:
  // "queued" (masked), "ignored", "handler" (already invoked), or a default
  // action ("terminate"/"stop"/"continue") for the scheduler to perform.
  send(pid, sig, { fromPid = null, payload = undefined } = {}) {
    const name = signalName(sig);
    const entry = this._entry(pid);
    this.sent++;
    const record = { pid, signal: name, number: SIGNALS[name], fromPid, payload };
    if (entry.masked.has(name) && !UNCATCHABLE.has(name)) {
      // Standard signals coalesce: one pending instance per signal type.
      if (!entry.pending.some((p) => p.signal === name)) entry.pending.push(record);
      this._log(record, "queued");
      return { ...record, action: "queued" };
    }
    return this._dispatch(entry, record);
  }
  _dispatch(entry, record) {
    const handler = entry.handlers.get(record.signal);
    if (handler === "ignore" && !UNCATCHABLE.has(record.signal)) {
      this._log(record, "ignored");
      return { ...record, action: "ignored" };
    }
    if (typeof handler === "function" && !UNCATCHABLE.has(record.signal)) {
      handler(record);
      this.delivered++;
      this._log(record, "handler");
      return { ...record, action: "handler" };
    }
    this.delivered++;
    const action = SIGNAL_DEFAULTS[record.signal];
    this._log(record, action);
    return { ...record, action };
  }
  deliverPending(pid) {
    const entry = this._entry(pid);
    const ready = entry.pending.filter((p) => !entry.masked.has(p.signal));
    entry.pending = entry.pending.filter((p) => entry.masked.has(p.signal));
    return ready.map((record) => this._dispatch(entry, record));
  }
  broadcast(pids, sig, opts = {}) {
    return pids.map((pid) => this.send(pid, sig, opts));
  }
  _log(record, action) {
    this.history.push({ ...record, action, seq: this.history.length + 1 });
    if (this.history.length > 4096) this.history.splice(0, this.history.length - 4096);
  }
  stats() {
    let pendingTotal = 0;
    for (const e of this.perProcess.values()) pendingTotal += e.pending.length;
    return { processes: this.perProcess.size, sent: this.sent, delivered: this.delivered, pending: pendingTotal };
  }
  serialize() {
    return {
      sent: this.sent, delivered: this.delivered,
      perProcess: [...this.perProcess.entries()].map(([pid, e]) => ({
        pid,
        // Function handlers cannot be serialized; their presence is noted
        // so restore can fall back to default disposition explicitly.
        handlers: [...e.handlers.entries()].map(([sig, h]) => [sig, typeof h === "function" ? "handler" : h]),
        masked: [...e.masked], pending: e.pending,
      })),
    };
  }
  static deserialize(data) {
    const center = new SignalCenter();
    center.sent = data.sent ?? 0;
    center.delivered = data.delivered ?? 0;
    for (const raw of data.perProcess ?? []) {
      const entry = center._entry(raw.pid);
      for (const [sig, disp] of raw.handlers ?? []) {
        if (disp === "ignore" || disp === "default") entry.handlers.set(sig, disp);
      }
      entry.masked = new Set(raw.masked ?? []);
      entry.pending = raw.pending ?? [];
    }
    return center;
  }
}
// --- pipes -------------------------------------------------------------------
export class Pipe {
  constructor(id, capacity = 65536) {
    assertInteger(capacity, "pipe capacity", { min: 64, max: 16 * 1024 * 1024 });
    this.id = id;
    this.capacity = capacity;
    this.buffer = new Uint8Array(capacity);
    this.head = 0; // read position
    this.length = 0;
    this.readers = 1;
    this.writers = 1;
    this.bytesWritten = 0;
    this.bytesRead = 0;
    this.writes = 0;
    this.reads = 0;
  }
  get freeSpace() { return this.capacity - this.length; }
  get eof() { return this.writers === 0 && this.length === 0; }
  addReader() { this.readers++; return this.readers; }
  addWriter() { this.writers++; return this.writers; }
  closeReader() {
    if (this.readers === 0) throw kerr("EBADF", `pipe ${this.id} has no readers to close`);
    this.readers--;
    return this.readers;
  }
  closeWriter() {
    if (this.writers === 0) throw kerr("EBADF", `pipe ${this.id} has no writers to close`);
    this.writers--;
    return this.writers;
  }
  // Partial writes are reported, never silently dropped: the caller decides
  // whether to block/retry the remainder (EAGAIN semantics when full).
  write(data) {
    if (this.readers === 0) throw kerr("EPIPE", `pipe ${this.id} has no readers`);
    if (this.writers === 0) throw kerr("EPIPE", `pipe ${this.id} write end closed`);
    const bytes = toBytes(data);
    if (bytes.length === 0) return { written: 0, wouldBlock: false };
    const n = Math.min(bytes.length, this.freeSpace);
    if (n === 0) return { written: 0, wouldBlock: true };
    for (let i = 0; i < n; i++) {
      this.buffer[(this.head + this.length + i) % this.capacity] = bytes[i];
    }
    this.length += n;
    this.bytesWritten += n;
    this.writes++;
    return { written: n, wouldBlock: n < bytes.length };
  }
  read(maxBytes = 4096) {
    assertInteger(maxBytes, "maxBytes", { min: 1 });
    if (this.length === 0) {
      if (this.writers === 0) return { data: new Uint8Array(0), eof: true, wouldBlock: false };
      return { data: new Uint8Array(0), eof: false, wouldBlock: true };
    }
    const n = Math.min(maxBytes, this.length);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = this.buffer[(this.head + i) % this.capacity];
    this.head = (this.head + n) % this.capacity;
    this.length -= n;
    this.bytesRead += n;
    this.reads++;
    return { data: out, eof: this.eof, wouldBlock: false };
  }
  readText(maxBytes = 4096) {
    const r = this.read(maxBytes);
    return { ...r, text: bytesToString(r.data) };
  }
  peek(maxBytes = 4096) {
    const n = Math.min(maxBytes, this.length);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = this.buffer[(this.head + i) % this.capacity];
    return out;
  }
  drain() {
    const out = this.peek(this.length);
    this.head = 0;
    this.length = 0;
    return out;
  }
  stats() {
    return {
      id: this.id, capacity: this.capacity, buffered: this.length,
      freeSpace: this.freeSpace, readers: this.readers, writers: this.writers,
      eof: this.eof, bytesWritten: this.bytesWritten, bytesRead: this.bytesRead,
      writes: this.writes, reads: this.reads,
    };
  }
  serialize() {
    return {
      id: this.id, capacity: this.capacity, readers: this.readers, writers: this.writers,
      bytesWritten: this.bytesWritten, bytesRead: this.bytesRead,
      writes: this.writes, reads: this.reads,
      dataB64: bytesToBase64(this.peek(this.length)),
    };
  }
  static deserialize(data) {
    const pipe = new Pipe(data.id, data.capacity);
    const bytes = base64ToBytes(data.dataB64 ?? "");
    pipe.buffer.set(bytes, 0);
    pipe.head = 0;
    pipe.length = bytes.length;
    pipe.readers = data.readers; pipe.writers = data.writers;
    pipe.bytesWritten = data.bytesWritten; pipe.bytesRead = data.bytesRead;
    pipe.writes = data.writes; pipe.reads = data.reads;
    return pipe;
  }
}
// --- message queues ------------------------------------------------------------
export class MessageQueue {
  constructor(id, opts = {}) {
    this.id = id;
    this.maxMessages = opts.maxMessages ?? 128;
    this.maxMessageBytes = opts.maxMessageBytes ?? 8192;
    assertInteger(this.maxMessages, "maxMessages", { min: 1 });
    assertInteger(this.maxMessageBytes, "maxMessageBytes", { min: 1 });
    this.messages = []; // {seq,type,priority,payload,senderPid}
    this.nextSeq = 1;
    this.sent = 0;
    this.received = 0;
    this.dropped = 0;
    this.closed = false;
  }
  send(type, payload, opts = {}) {
    if (this.closed) throw kerr("EIDRM", `queue ${this.id} closed`);
    assertInteger(type, "message type", { min: 1 });
    const priority = opts.priority ?? 0;
    assertInteger(priority, "priority", { min: -100, max: 100 });
    const payloadText = typeof payload === "string" ? payload : JSON.stringify(payload);
    if (payloadText === undefined) throw kerr("EINVAL", "payload is not serializable");
    if (toBytes(payloadText).length > this.maxMessageBytes) {
      throw kerr("EMSGSIZE", `message exceeds ${this.maxMessageBytes} bytes`);
    }
    if (this.messages.length >= this.maxMessages) {
      if (opts.dropIfFull) { this.dropped++; return { queued: false, dropped: true }; }
      throw kerr("EAGAIN", `queue ${this.id} full (${this.maxMessages})`);
    }
    const msg = {
      seq: this.nextSeq++, type, priority,
      payload: typeof payload === "string" ? payload : structuredClone(payload),
      senderPid: opts.senderPid ?? null,
    };
    this.messages.push(msg);
    this.sent++;
    return { queued: true, seq: msg.seq, depth: this.messages.length };
  }
  // SysV msgrcv semantics: type 0 = first message, type > 0 = first of that
  // exact type, type < 0 = first message with the lowest type <= |type|.
  // Within equal type selection, higher priority wins, then FIFO.
  _selectIndex(type) {
    let candidates = this.messages.map((m, i) => ({ m, i }));
    if (type > 0) candidates = candidates.filter(({ m }) => m.type === type);
    else if (type < 0) {
      const eligible = candidates.filter(({ m }) => m.type <= -type);
      if (eligible.length === 0) return -1;
      const lowestType = Math.min(...eligible.map(({ m }) => m.type));
      candidates = eligible.filter(({ m }) => m.type === lowestType);
    }
    if (candidates.length === 0) return -1;
    candidates.sort((a, b) => b.m.priority - a.m.priority || a.m.seq - b.m.seq);
    return candidates[0].i;
  }
  receive(type = 0, opts = {}) {
    assertInteger(type, "message type");
    const idx = this._selectIndex(type);
    if (idx === -1) {
      if (opts.nonBlocking) throw kerr("ENOMSG", `no message of type ${type} in queue ${this.id}`);
      return null; // caller would block
    }
    const [msg] = this.messages.splice(idx, 1);
    this.received++;
    return { ...msg };
  }
  peek(type = 0) {
    const idx = this._selectIndex(type);
    return idx === -1 ? null : { ...this.messages[idx] };
  }
  drain(type = 0) {
    const out = [];
    let msg;
    while ((msg = this.receive(type)) !== null) out.push(msg);
    return out;
  }
  purge(type = undefined) {
    const before = this.messages.length;
    this.messages = type === undefined ? [] : this.messages.filter((m) => m.type !== type);
    return before - this.messages.length;
  }
  close() { this.closed = true; return this.stats(); }
  stats() {
    const byType = {};
    for (const m of this.messages) byType[m.type] = (byType[m.type] ?? 0) + 1;
    return {
      id: this.id, depth: this.messages.length, maxMessages: this.maxMessages,
      maxMessageBytes: this.maxMessageBytes, byType,
      sent: this.sent, received: this.received, dropped: this.dropped,
      closed: this.closed,
    };
  }
  serialize() {
    return {
      id: this.id, maxMessages: this.maxMessages, maxMessageBytes: this.maxMessageBytes,
      nextSeq: this.nextSeq, sent: this.sent, received: this.received,
      dropped: this.dropped, closed: this.closed,
      messages: structuredClone(this.messages),
    };
  }
  static deserialize(data) {
    const q = new MessageQueue(data.id, { maxMessages: data.maxMessages, maxMessageBytes: data.maxMessageBytes });
    q.messages = structuredClone(data.messages ?? []);
    q.nextSeq = data.nextSeq; q.sent = data.sent; q.received = data.received;
    q.dropped = data.dropped; q.closed = data.closed;
    return q;
  }
}
// --- manager -------------------------------------------------------------------
export class IPCManager {
  constructor() {
    this.pipes = new Map();
    this.queues = new Map();
    this.signals = new SignalCenter();
    this.nextPipeId = 1;
    this.nextQueueId = 1;
  }
  createPipe(capacity = 65536) {
    const pipe = new Pipe(this.nextPipeId++, capacity);
    this.pipes.set(pipe.id, pipe);
    return pipe;
  }
  getPipe(id) {
    const pipe = this.pipes.get(id);
    if (!pipe) throw kerr("ENOENT", `pipe ${id}`);
    return pipe;
  }
  destroyPipe(id) {
    this.getPipe(id);
    this.pipes.delete(id);
    return true;
  }
  createQueue(opts = {}) {
    const queue = new MessageQueue(this.nextQueueId++, opts);
    this.queues.set(queue.id, queue);
    return queue;
  }
  getQueue(id) {
    const queue = this.queues.get(id);
    if (!queue) throw kerr("ENOENT", `message queue ${id}`);
    return queue;
  }
  destroyQueue(id) {
    this.getQueue(id);
    this.queues.delete(id);
    return true;
  }
  listPipes() { return [...this.pipes.values()].map((p) => p.stats()); }
  listQueues() { return [...this.queues.values()].map((q) => q.stats()); }
  stats() {
    return {
      pipes: this.listPipes(), queues: this.listQueues(),
      signals: this.signals.stats(),
    };
  }
  serialize() {
    return {
      nextPipeId: this.nextPipeId, nextQueueId: this.nextQueueId,
      pipes: [...this.pipes.values()].map((p) => p.serialize()),
      queues: [...this.queues.values()].map((q) => q.serialize()),
      signals: this.signals.serialize(),
    };
  }
  static deserialize(data) {
    if (!data) throw kerr("EINVAL", "corrupt IPC snapshot");
    const ipc = new IPCManager();
    ipc.nextPipeId = data.nextPipeId; ipc.nextQueueId = data.nextQueueId;
    for (const raw of data.pipes ?? []) ipc.pipes.set(raw.id, Pipe.deserialize(raw));
    for (const raw of data.queues ?? []) ipc.queues.set(raw.id, MessageQueue.deserialize(raw));
    ipc.signals = SignalCenter.deserialize(data.signals ?? {});
    return ipc;
  }
}
export { assertOneOf };
