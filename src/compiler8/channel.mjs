import { allocId } from "./values.mjs";
export class PawChan {
  constructor(elemType = null, capacity = 0) {
    this.tag = "chan";
    this.id = allocId();
    this.elemType = elemType;
    this.capacity = Math.max(0, capacity | 0);
    this.buffer = [];
    this.closed = false;
    this.waiters = [];
    this.totalSent = 0;
    this.totalReceived = 0;
    this.name = "";
  }
  get length() {
    return this.buffer.length;
  }
  get isBuffered() {
    return this.capacity > 0;
  }
  get hasSpace() {
    return this.buffer.length < this.capacity;
  }
  get hasData() {
    return this.buffer.length > 0;
  }
  recvWaiters() {
    return this.waiters.filter((w) => w.kind === "recv");
  }
  sendWaiters() {
    return this.waiters.filter((w) => w.kind === "send");
  }
  firstRecvWaiter() {
    return this.waiters.find((w) => w.kind === "recv") ?? null;
  }
  firstSendWaiter() {
    return this.waiters.find((w) => w.kind === "send") ?? null;
  }
  canSend() {
    return this.closed || this.hasSpace || this.firstRecvWaiter() !== null;
  }
  canRecv() {
    return this.hasData || this.closed || this.firstSendWaiter() !== null;
  }
  removeWaiter(waiter) {
    const idx = this.waiters.indexOf(waiter);
    if (idx >= 0) this.waiters.splice(idx, 1);
  }
  removeWaitersFor(goroutine) {
    this.waiters = this.waiters.filter((w) => w.goroutine !== goroutine);
  }
  describe() {
    return `chan#${this.id}(cap=${this.capacity},len=${this.length},closed=${this.closed},waiters=${this.waiters.length})`;
  }
}
export function makeChan(elemType, capacity = 0) {
  if (capacity < 0) throw new Error("make chan: negative capacity");
  return new PawChan(elemType, capacity);
}
export function isClosedChan(ch) {
  return ch instanceof PawChan && ch.closed;
}
export function chanStats(ch) {
  return {
    capacity: ch.capacity,
    length: ch.length,
    closed: ch.closed,
    sent: ch.totalSent,
    received: ch.totalReceived,
    sendWaiters: ch.sendWaiters().length,
    recvWaiters: ch.recvWaiters().length,
  };
}
