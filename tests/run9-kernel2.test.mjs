import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Kernel, PhysicalMemory, PageTable, TLB, MMU, PageFault, AddressSpace,
  decomposeAddress, composeAddress, buildElf, parseElf, validateElf, loadElf,
  elfSummary, isElf, Pipe, createPipePair, FileDescriptorTable, OpenFile,
  FutexTable, FutexMutex, FutexCondition, MLFQScheduler, initSched,
  ProcessTable, SignalState, PAGE_SIZE, PROT_READ, PROT_WRITE, PROT_EXEC,
  PROT_NONE, MAP_PRIVATE, MAP_SHARED, MAP_ANONYMOUS, MAP_FIXED,
  PTE_PRESENT, PTE_WRITABLE, PTE_USER, PTE_COW, SIGNALS, SIG_IGN, SIG_DFL,
  SIG_BLOCK, SIG_UNBLOCK, O_RDONLY, O_WRONLY, O_RDWR, O_CREAT, O_NONBLOCK,
  O_CLOEXEC, O_APPEND, POLLIN, POLLOUT, POLLHUP, ERRNO, ET_DYN, PF_R, PF_W,
  PF_X, PIPE_BUF, WAIT_WNOHANG, FUTEX_WAIT, FUTEX_WAKE, FUTEX_PRIVATE_FLAG,
} from '../src/kernel2/index.mjs';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
function freshSpace(frames = 1024) {
  const physical = new PhysicalMemory({ totalFrames: frames, reservedFrames: 16 });
  return { physical, space: new AddressSpace({ physical }) };
}

// ---------- frames ----------
test('frames: alloc/free/refcount and reserved protection', () => {
  const phys = new PhysicalMemory({ totalFrames: 64, reservedFrames: 4 });
  const f = phys.alloc();
  assert.equal(phys.refCount(f), 1);
  phys.ref(f);
  assert.equal(phys.unref(f), false);
  assert.equal(phys.unref(f), true);
  assert.throws(() => phys.unref(f), /double free/);
  assert.throws(() => phys.unref(0), /reserved/);
  assert.equal(phys.stats().usedFrames, 4);
});
test('frames: contiguous allocation, copy, physical IO', () => {
  const phys = new PhysicalMemory({ totalFrames: 128, reservedFrames: 0 });
  const run = phys.allocContiguous(4);
  assert.deepEqual(run, [run[0], run[0] + 1, run[0] + 2, run[0] + 3]);
  phys.writePhysical(run[0] * PAGE_SIZE + PAGE_SIZE - 2, enc('abcd'));
  assert.equal(dec(phys.readPhysical(run[0] * PAGE_SIZE + PAGE_SIZE - 2, 4)), 'abcd');
  const copy = phys.copyFrame(run[1]);
  assert.equal(dec(phys.peekPage(copy).subarray(0, 2)), 'cd');
  assert.ok(phys.largestFreeRun() > 100);
  assert.ok(phys.fragmentation() >= 0 && phys.fragmentation() < 1);
});
test('frames: exhaustion raises ENOMEM', () => {
  const phys = new PhysicalMemory({ totalFrames: 8, reservedFrames: 8 });
  assert.throws(() => phys.alloc(), (e) => e.errno === ERRNO.ENOMEM);
});

// ---------- paging / TLB / MMU ----------
test('paging: address decompose/compose roundtrip', () => {
  const va = composeAddress({ pml4: 1, pdpt: 2, pd: 3, pt: 4, offset: 123 });
  assert.deepEqual(decomposeAddress(va), { pml4: 1, pdpt: 2, pd: 3, pt: 4, offset: 123 });
  assert.throws(() => composeAddress({ pt: 512 }), /pt/);
});
test('paging: map/lookup/unmap prunes tables and clones COW', () => {
  const pt = new PageTable({ asid: 7 });
  pt.map(0x400000, 42, PTE_PRESENT | PTE_WRITABLE | PTE_USER);
  pt.map(0x401000, 43, PTE_PRESENT | PTE_USER);
  assert.equal(pt.translate(0x400123).physical, 42 * PAGE_SIZE + 0x123);
  assert.throws(() => pt.map(0x400000, 44), /already mapped/);
  const shared = [];
  const clone = pt.clone({ cow: true, onShare: (f) => shared.push(f) });
  assert.deepEqual(shared, [42, 43]);
  assert.ok(pt.lookup(0x400000).flags & PTE_COW);
  assert.ok(!(pt.lookup(0x400000).flags & PTE_WRITABLE));
  assert.ok(clone.lookup(0x400000).flags & PTE_COW);
  assert.equal(pt.unmap(0x400000).frame, 42);
  assert.equal(pt.lookup(0x400000), null);
  assert.equal(pt.stats().mappedPages, 1);
});
test('tlb: LRU eviction, ASID isolation, invalidation, hit rate', () => {
  const tlb = new TLB({ capacity: 2 });
  tlb.insert(1, 0x1000, 10, PTE_PRESENT);
  tlb.insert(1, 0x2000, 11, PTE_PRESENT);
  assert.equal(tlb.lookup(1, 0x1000).frame, 10); // refresh 0x1000
  tlb.insert(1, 0x3000, 12, PTE_PRESENT); // evicts 0x2000
  assert.equal(tlb.peek(1, 0x2000), null);
  assert.ok(tlb.peek(1, 0x1000));
  assert.equal(tlb.lookup(2, 0x1000), null); // different ASID misses
  assert.equal(tlb.invalidate(1, 0x1000), true);
  assert.ok(tlb.stats().hitRate > 0);
  tlb.insert(3, 0x9000, 1, PTE_PRESENT);
  assert.equal(tlb.flushAsid(3), 1);
});
test('mmu: translate, protection fault, demand handler retry', () => {
  const phys = new PhysicalMemory({ totalFrames: 64, reservedFrames: 0 });
  const frame = phys.alloc();
  const mmu = new MMU({ physical: phys });
  mmu.mapPage(0x10000, frame, PTE_PRESENT | PTE_USER); // read-only
  mmu.write; // (no-op reference guard)
  assert.equal(mmu.readByte(0x10000), 0);
  assert.throws(() => mmu.writeByte(0x10000, 1),
    (e) => e instanceof PageFault && e.present && e.write);
  assert.throws(() => mmu.readByte(0x99000),
    (e) => e instanceof PageFault && !e.present);
  mmu.onFault = (va) => {
    const f = phys.alloc();
    mmu.pageTable.map(va - (va % PAGE_SIZE), f, PTE_PRESENT | PTE_USER | PTE_WRITABLE);
    return true;
  };
  mmu.writeByte(0x99000, 0x5a);
  assert.equal(mmu.readByte(0x99000), 0x5a);
  mmu.writeString(0x99010, 'paw');
  assert.equal(mmu.readString(0x99010), 'paw');
});

// ---------- virtual memory ----------
test('vm: mmap demand paging, read/write across pages', () => {
  const { space } = freshSpace();
  const addr = space.mmap({ length: PAGE_SIZE * 2 + 10 });
  assert.equal(addr % PAGE_SIZE, 0);
  assert.equal(space.residentPages(), 0); // lazy
  space.write(addr + PAGE_SIZE - 2, enc('hello paw'));
  assert.equal(dec(space.read(addr + PAGE_SIZE - 2, 9)), 'hello paw');
  assert.equal(space.residentPages(), 2);
  assert.ok(space.maps().includes('rw-p'));
  assert.equal(space.smaps()[0].residentPages, 2);
});
test('vm: MAP_FIXED replaces, munmap splits region', () => {
  const { space, physical } = freshSpace();
  const addr = space.mmap({ length: PAGE_SIZE * 3, address: 0x1000000, flags: MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED });
  space.writeByte(addr, 1); space.writeByte(addr + PAGE_SIZE, 2); space.writeByte(addr + 2 * PAGE_SIZE, 3);
  const before = physical.usedFrames;
  const res = space.munmap(addr + PAGE_SIZE, PAGE_SIZE);
  assert.equal(res.removedPages, 1);
  assert.equal(physical.usedFrames, before - 1);
  assert.equal(space.regions.length, 2);
  assert.equal(space.readByte(addr), 1);
  assert.equal(space.readByte(addr + 2 * PAGE_SIZE), 3);
  assert.throws(() => space.readByte(addr + PAGE_SIZE), PageFault);
});
test('vm: mprotect enforces permissions and merges back', () => {
  const { space } = freshSpace();
  const addr = space.mmap({ length: PAGE_SIZE * 2 });
  space.writeByte(addr, 9);
  space.mprotect(addr, PAGE_SIZE, PROT_READ);
  assert.equal(space.readByte(addr), 9);
  assert.throws(() => space.writeByte(addr, 1), PageFault);
  space.writeByte(addr + PAGE_SIZE, 2); // second page still writable
  space.mprotect(addr, PAGE_SIZE, PROT_READ | PROT_WRITE);
  space.writeByte(addr, 10);
  assert.equal(space.readByte(addr), 10);
  assert.equal(space.regions.length, 1);
  assert.throws(() => space.mprotect(0x777000, PAGE_SIZE, PROT_READ),
    (e) => e.errno === ERRNO.ENOMEM);
});
test('vm: PROT_NONE guard page faults', () => {
  const { space } = freshSpace();
  const addr = space.mmap({ length: PAGE_SIZE, prot: PROT_NONE });
  assert.throws(() => space.readByte(addr), PageFault);
  assert.throws(() => space.writeByte(addr, 1), PageFault);
});
test('vm: brk/sbrk grow, shrink and free', () => {
  const { space } = freshSpace();
  const base = space.brk();
  const old = space.sbrk(PAGE_SIZE * 2);
  assert.equal(old, base);
  space.write(base, enc('heap!'));
  assert.equal(dec(space.read(base, 5)), 'heap!');
  space.sbrk(-PAGE_SIZE * 2);
  assert.equal(space.brk(), base);
  assert.throws(() => space.readByte(base), PageFault);
});
test('vm: fork is copy-on-write in both directions', () => {
  const { space, physical } = freshSpace();
  const addr = space.mmap({ length: PAGE_SIZE });
  space.write(addr, enc('shared-page'));
  const frameBefore = space.pageTable.lookup(addr).frame;
  const child = space.fork();
  assert.equal(child.pageTable.lookup(addr).frame, frameBefore);
  assert.equal(physical.refCount(frameBefore), 2);
  assert.equal(dec(child.read(addr, 11)), 'shared-page');
  child.write(addr, enc('child-only!'));
  assert.equal(dec(space.read(addr, 11)), 'shared-page');
  assert.equal(dec(child.read(addr, 11)), 'child-only!');
  assert.equal(physical.refCount(frameBefore), 1);
  assert.equal(child.cowBreaks, 1);
  // Parent now sole owner: write reuses frame without another copy.
  const copies = physical.cowCopies;
  space.write(addr, enc('parent-now!'));
  assert.equal(physical.cowCopies, copies);
  assert.equal(dec(child.read(addr, 11)), 'child-only!');
});
test('vm: shared mapping writes are visible after fork', () => {
  const { space } = freshSpace();
  const addr = space.mmap({ length: PAGE_SIZE, flags: MAP_SHARED | MAP_ANONYMOUS });
  space.write(addr, enc('before'));
  const child = space.fork();
  child.write(addr, enc('after!'));
  assert.equal(dec(space.read(addr, 6)), 'after!');
});
test('vm: file-backed mmap demand-loads and zero-fills BSS tail', () => {
  const { space } = freshSpace();
  const data = enc('file-contents');
  const addr = space.mmap({ length: PAGE_SIZE, flags: MAP_PRIVATE, file: data, prot: PROT_READ });
  assert.equal(dec(space.read(addr, 13)), 'file-contents');
  assert.equal(space.readByte(addr + 100), 0);
  assert.throws(() => space.writeByte(addr, 1), PageFault);
});
test('vm: stack setup lays out argc/argv', () => {
  const { space } = freshSpace();
  const { stackPointer } = space.setupStack({ argv: ['paw', '--cute'], envp: ['A=1'] });
  const view = new DataView(space.read(stackPointer, 8 * 6).buffer);
  assert.equal(Number(view.getBigUint64(0, true)), 2);
  const argv0 = Number(view.getBigUint64(8, true));
  assert.equal(space.readString(argv0), 'paw');
  const argv1 = Number(view.getBigUint64(16, true));
  assert.equal(space.readString(argv1), '--cute');
});
test('vm: destroy frees frames exactly once', () => {
  const { space, physical } = freshSpace();
  const base = physical.usedFrames;
  const addr = space.mmap({ length: PAGE_SIZE * 3 });
  space.writeByte(addr, 1); space.writeByte(addr + PAGE_SIZE, 1);
  assert.equal(space.destroy(), 2);
  assert.equal(physical.usedFrames, base);
  assert.equal(space.destroy(), 0);
});

// ---------- ELF ----------
test('elf: build/parse roundtrip with interp', () => {
  const bytes = buildElf({ interp: '/lib64/ld-linux.so.2' });
  assert.ok(isElf(bytes));
  const parsed = parseElf(bytes);
  assert.equal(parsed.interp, '/lib64/ld-linux.so.2');
  assert.equal(parsed.header.machine, 62);
  assert.equal(validateElf(parsed).ok, true);
  assert.match(elfSummary(parsed), /ELF64 EXEC x86-64/);
});
test('elf: rejects garbage and truncated files', () => {
  assert.throws(() => parseElf(enc('not an elf at all, nope nope nope nope nope nope nope nope nope!')),
    (e) => e.errno === ERRNO.ENOEXEC);
  assert.throws(() => parseElf(new Uint8Array(10)), (e) => e.errno === ERRNO.ENOEXEC);
});
test('elf: load maps segments, BSS is zero, heap follows image', () => {
  const { space } = freshSpace();
  const bytes = buildElf({
    entry: 0x400100,
    segments: [
      { vaddr: 0x400000, data: enc('TEXT'), memSize: PAGE_SIZE, pflags: PF_R | PF_X },
      { vaddr: 0x402000, data: enc('DATA'), memSize: PAGE_SIZE * 2, pflags: PF_R | PF_W },
    ],
  });
  const loaded = loadElf(bytes, space);
  assert.equal(loaded.entry, 0x400100);
  assert.equal(dec(space.read(0x400000, 4)), 'TEXT');
  assert.equal(dec(space.read(0x402000, 4)), 'DATA');
  assert.equal(space.readByte(0x402000 + PAGE_SIZE + 50), 0); // BSS
  space.writeByte(0x402000, 0x58);
  assert.throws(() => space.writeByte(0x400000, 1), PageFault); // text is RO
  assert.ok(space.brk() >= 0x404000);
  assert.ok(loaded.auxv.some(([k]) => k === 9));
});
test('elf: ET_DYN gets a load bias', () => {
  const { space } = freshSpace();
  const bytes = buildElf({
    type: ET_DYN, entry: 0x100,
    segments: [{ vaddr: 0, data: enc('PIE!'), memSize: PAGE_SIZE, pflags: PF_R | PF_X }],
  });
  const loaded = loadElf(bytes, space);
  assert.ok(loaded.loadBias > 0);
  assert.equal(loaded.entry, loaded.loadBias + 0x100);
  assert.equal(dec(space.read(loaded.loadBias, 4)), 'PIE!');
});
test('elf: validator flags W+X and bad entry', () => {
  const wx = parseElf(buildElf({
    entry: 0x400100,
    segments: [{ vaddr: 0x400000, data: enc('x'), memSize: PAGE_SIZE, pflags: PF_R | PF_W | PF_X }],
  }));
  assert.ok(validateElf(wx).problems.some((p) => p.includes('W+X')));
  const badEntry = parseElf(buildElf({ entry: 0xdead000 }));
  assert.ok(validateElf(badEntry).problems.some((p) => p.includes('entry')));
});

// ---------- pipes & fds ----------
test('pipe: write/read, wrap-around ring buffer', () => {
  const pipe = new Pipe({ capacity: 16 });
  pipe.openRead(); pipe.openWrite();
  assert.equal(pipe.write(enc('0123456789')), 10);
  assert.equal(dec(pipe.read(8)), '01234567');
  assert.equal(pipe.write(enc('abcdefghij')), 10);
  assert.equal(dec(pipe.read(12)), '89abcdefghij');
  assert.equal(pipe.read(1), null); // empty, writer open: would block
});
test('pipe: EOF when writers close, EPIPE when readers close', () => {
  const { pipe, readEnd, writeEnd } = createPipePair();
  writeEnd.write(enc('bye'));
  writeEnd.unref();
  assert.equal(dec(readEnd.read(10)), 'bye');
  assert.equal(readEnd.read(10).length, 0); // EOF
  assert.ok(pipe.poll(POLLIN) & POLLHUP);
  const pair2 = createPipePair();
  pair2.readEnd.unref();
  assert.throws(() => pair2.writeEnd.write(enc('x')), (e) => e.errno === ERRNO.EPIPE);
});
test('pipe: PIPE_BUF atomicity and partial large writes', () => {
  const pipe = new Pipe({ capacity: PIPE_BUF + 100 });
  pipe.openRead(); pipe.openWrite();
  assert.equal(pipe.write(new Uint8Array(PIPE_BUF)), PIPE_BUF);
  assert.equal(pipe.write(new Uint8Array(200)), -1); // atomic: not enough room
  pipe.read(PIPE_BUF);
  assert.equal(pipe.write(new Uint8Array(PIPE_BUF + 500)), PIPE_BUF + 100);
  assert.ok(pipe.poll(POLLIN) & POLLIN);
});
test('fd table: dup shares offset, dup2 replaces, cloexec closes', () => {
  const table = new FileDescriptorTable();
  const inode = { path: '/x', data: enc('0123456789') };
  const fd = table.install(new OpenFile({ kind: 'file', flags: O_RDONLY, inode }));
  const dupFd = table.dup(fd);
  assert.equal(dec(table.get(fd).read(3)), '012');
  assert.equal(dec(table.get(dupFd).read(3)), '345'); // shared offset
  table.setCloexec(dupFd, true);
  assert.deepEqual(table.closeOnExec(), [dupFd]);
  assert.throws(() => table.get(dupFd), (e) => e.errno === ERRNO.EBADF);
  const target = table.dup2(fd, 9);
  assert.equal(target, 9);
  const forked = table.fork();
  forked.close(fd);
  assert.ok(table.has(fd)); // parent copy unaffected
});
test('fd: file write grows, append seeks to end, pipe seek is ESPIPE', () => {
  const inode = { path: '/y', data: enc('hi') };
  const file = new OpenFile({ kind: 'file', flags: O_RDWR | O_APPEND, inode });
  file.write(enc(' there'));
  assert.equal(dec(inode.data), 'hi there');
  assert.equal(file.seek(0), 0);
  assert.equal(dec(file.read(2)), 'hi');
  const { readEnd } = createPipePair();
  assert.throws(() => readEnd.seek(0), (e) => e.errno === ERRNO.ESPIPE);
  assert.ok(readEnd.poll(POLLIN) === 0);
});

// ---------- futex ----------
test('futex: EAGAIN on changed value, wake wakes FIFO', () => {
  const table = new FutexTable();
  assert.equal(table.wait(0x1000, 1, 2, { pid: 5 }).status, 'eagain');
  const a = table.wait(0x1000, 1, 1, { pid: 5 });
  const b = table.wait(0x1000, 1, 1, { pid: 6 });
  assert.equal(a.status, 'waiting');
  const { woken } = table.wake(0x1000, 1, { pid: 5 });
  // private futexes are per-pid: only pid 5's queue is addressed
  assert.equal(woken[0].pid, 5);
  assert.equal(table.queueLength(0x1000, { pid: 6 }), 1);
  assert.equal(b.waiter.state, 'waiting');
  assert.throws(() => table.wait(0x1001, 0, 0), /aligned/);
});
test('futex: bitset wake, requeue, timeout', () => {
  const table = new FutexTable();
  table.wait(0x2000, 0, 0, { pid: 1, bitset: 0b01 });
  table.wait(0x2000, 0, 0, { pid: 1, bitset: 0b10 });
  const { count } = table.wake(0x2000, 10, { pid: 1, bitset: 0b10 });
  assert.equal(count, 1);
  table.wait(0x3000, 0, 0, { pid: 1 });
  table.wait(0x3000, 0, 0, { pid: 1 });
  const rq = table.requeue(0x3000, 0x4000, { wakeCount: 1, pid: 1 });
  assert.equal(rq.wokenCount, 1);
  assert.equal(rq.movedCount, 1);
  assert.equal(table.queueLength(0x4000, { pid: 1 }), 1);
  table.wait(0x5000, 0, 0, { pid: 1, timeoutTicks: 5 });
  assert.equal(table.advanceTime(4).length, 0);
  assert.equal(table.advanceTime(1).length, 1);
  assert.equal(table.stats().timeouts, 1);
});
test('futex mutex + condition variable semantics', () => {
  const table = new FutexTable();
  const mutex = new FutexMutex(table, 0x8000, { pid: 1 });
  assert.equal(mutex.lock('a').status, 'acquired');
  assert.equal(mutex.lock('b').status, 'waiting');
  assert.throws(() => mutex.unlock('b'), /non-owner/);
  const { count } = mutex.unlock('a');
  assert.equal(count, 1);
  const cond = new FutexCondition(table, 0x9000, { pid: 1 });
  cond.wait(2); cond.wait(3);
  assert.equal(cond.signal().count, 1);
  assert.equal(cond.broadcast().count, 1);
});

// ---------- scheduler ----------
function task(pid, level = 0) {
  const t = { pid, state: 'ready' };
  initSched(t, { level });
  return t;
}
test('mlfq: CPU hog is demoted through levels', () => {
  const sched = new MLFQScheduler({ boostInterval: 0, agingThreshold: 10000 });
  const hog = task(1);
  sched.enqueue(hog);
  sched.run(30);
  assert.ok(hog.sched.level >= 2, `level=${hog.sched.level}`);
  assert.ok(hog.sched.demotions >= 2);
  assert.equal(hog.sched.runtime, 29); // first tick only dispatches
});
test('mlfq: interactive task keeps top level, hog sinks below it', () => {
  const sched = new MLFQScheduler({ boostInterval: 0, agingThreshold: 10000 });
  const hog = task(1);
  const interactive = task(2);
  sched.enqueue(hog); sched.enqueue(interactive);
  // Interactive runs 1 tick then blocks, repeatedly.
  for (let round = 0; round < 10; round++) {
    let ran = null;
    for (let i = 0; i < 20 && ran !== interactive; i++) ran = sched.tick();
    if (sched.current === interactive) { sched.block(interactive); sched.current = null; }
    sched.run(3);
    sched.wake(interactive);
  }
  assert.ok(hog.sched.level > interactive.sched.level);
});
test('mlfq: periodic boost returns everyone to level 0', () => {
  const sched = new MLFQScheduler({ boostInterval: 20, agingThreshold: 10000 });
  const hog = task(1);
  sched.enqueue(hog);
  sched.run(19);
  assert.ok(hog.sched.level > 0 || sched.now < 20);
  sched.run(5);
  assert.ok(sched.stats().boosts >= 1);
});
test('mlfq: sleep/wake and yield round-robin', () => {
  const sched = new MLFQScheduler({ boostInterval: 0 });
  const a = task(1); const b = task(2);
  sched.enqueue(a); sched.enqueue(b);
  assert.equal(sched.tick().pid, 1);
  sched.yield(a);
  assert.equal(sched.tick().pid, 2);
  sched.sleep(b, 5);
  const trace = sched.run(10);
  assert.ok(trace.includes(1));
  assert.ok(sched.now >= 5);
  assert.equal(b.state === 'ready' || b.state === 'running', true);
});
test('mlfq: aging promotes starved low-level task', () => {
  const sched = new MLFQScheduler({ boostInterval: 0, agingThreshold: 5 });
  const low = task(99, 3);
  sched.enqueue(low);
  for (let pid = 1; pid <= 4; pid++) sched.enqueue(task(pid));
  sched.run(8);
  assert.ok(low.sched.level < 3, `level=${low.sched.level}`);
});
test('mlfq: nice values clamp and shift level', () => {
  const sched = new MLFQScheduler();
  const t = task(1, 1);
  sched.enqueue(t);
  assert.equal(sched.setNice(t, -100), -20);
  assert.equal(sched.setNice(t, 100), 19);
});

// ---------- processes & signals ----------
test('signals: handler, ignore, blocking mask, coalescing', () => {
  const state = new SignalState();
  let caught = 0;
  state.setHandler(SIG_IGN === 1 ? SIGNALS.SIGUSR1 : 0, () => caught++);
  state.setHandler(SIGNALS.SIGUSR2, SIG_IGN);
  state.send(SIGNALS.SIGUSR2);
  assert.equal(state.pending.size, 0);
  state.setMask(SIG_BLOCK, [SIGNALS.SIGUSR1]);
  state.send(SIGNALS.SIGUSR1);
  state.send(SIGNALS.SIGUSR1); // coalesces
  assert.equal(state.pending.size, 1);
  assert.equal(state.dequeue(), null); // blocked
  state.setMask(SIG_UNBLOCK, [SIGNALS.SIGUSR1]);
  const info = state.dequeue();
  assert.equal(info.sig, SIGNALS.SIGUSR1);
  state.getHandler(SIGNALS.SIGUSR1)(info.sig, info);
  assert.equal(caught, 1);
  assert.throws(() => state.setHandler(SIGNALS.SIGKILL, SIG_IGN), /cannot catch/);
  state.setMask(SIG_BLOCK, [SIGNALS.SIGKILL, SIGNALS.SIGTERM]);
  assert.equal(state.isBlocked(SIGNALS.SIGKILL), false);
  assert.equal(state.isBlocked(SIGNALS.SIGTERM), true);
});
test('process: fork/exit/waitpid lifecycle with SIGCHLD', () => {
  const phys = new PhysicalMemory({ totalFrames: 1024, reservedFrames: 16 });
  const table = new ProcessTable({ physical: phys });
  const init = table.create({ name: 'init', ppid: 0 });
  const parent = table.create({ name: 'parent', ppid: 1 });
  const child = table.fork(parent);
  assert.equal(child.ppid, parent.pid);
  assert.equal(table.waitpid(parent, -1, { options: WAIT_WNOHANG }).pid, 0);
  assert.equal(table.waitpid(parent, -1), null); // would block
  table.exit(child, 42);
  assert.ok(child.isZombie);
  assert.ok(parent.signals.pending.has(SIGNALS.SIGCHLD));
  const result = table.waitpid(parent, child.pid);
  assert.equal(result.exitCode, 42);
  assert.equal(result.status, 42 << 8);
  assert.equal(table.get(child.pid), null);
  assert.throws(() => table.waitpid(parent, -1), (e) => e.errno === ERRNO.ECHILD);
  assert.ok(init.pid === 1);
});
test('process: orphans reparent to init and init can reap them', () => {
  const phys = new PhysicalMemory({ totalFrames: 1024, reservedFrames: 16 });
  const table = new ProcessTable({ physical: phys });
  table.create({ name: 'init', ppid: 0 });
  const parent = table.create({ name: 'parent', ppid: 1 });
  const child = table.fork(parent);
  table.exit(parent, 0);
  assert.equal(child.ppid, 1);
  table.exit(child, 3);
  assert.ok(child.isZombie);
  assert.equal(table.waitpid(table.get(1), child.pid).exitCode, 3);
  assert.equal(table.get(child.pid), null);
});
test('process: SIGTERM terminates, SIGSTOP/SIGCONT stop and resume', () => {
  const phys = new PhysicalMemory({ totalFrames: 1024, reservedFrames: 16 });
  const table = new ProcessTable({ physical: phys });
  table.create({ name: 'init', ppid: 0 });
  const proc = table.create({ name: 'victim', ppid: 1 });
  proc.signals.send(SIGNALS.SIGSTOP);
  table.deliverAll(proc);
  assert.equal(proc.state, 'stopped');
  assert.equal(proc.waitStatus(), 0x7f | (SIGNALS.SIGSTOP << 8));
  proc.signals.send(SIGNALS.SIGCONT);
  table.deliverAll(proc);
  assert.equal(proc.state, 'ready');
  proc.signals.send(SIGNALS.SIGTERM);
  const actions = table.deliverAll(proc);
  assert.equal(actions[0].action, 'terminate');
  assert.ok(proc.isZombie);
  assert.equal(proc.exitSignal, SIGNALS.SIGTERM);
  assert.equal(proc.exitStatus(), 128 + SIGNALS.SIGTERM);
});
test('process: exec resets caught handlers, keeps ignored, closes cloexec', () => {
  const kernel = new Kernel();
  kernel.boot();
  const proc = kernel.spawn('before');
  proc.signals.setHandler(SIGNALS.SIGUSR1, () => {});
  proc.signals.setHandler(SIGNALS.SIGUSR2, SIG_IGN);
  const [rfd, wfd] = kernel.syscall(proc, 'pipe2', O_CLOEXEC);
  assert.ok(rfd >= 3 && wfd >= 3);
  assert.equal(kernel.syscall(proc, 'execve', '/bin/paw', ['paw']), 0);
  assert.equal(proc.signals.getHandler(SIGNALS.SIGUSR1), SIG_DFL);
  assert.equal(proc.signals.getHandler(SIGNALS.SIGUSR2), SIG_IGN);
  assert.equal(kernel.syscall(proc, 'close', rfd), -ERRNO.EBADF);
  assert.ok(proc.entryPoint > 0);
});
test('process: kill permission and process groups', () => {
  const phys = new PhysicalMemory({ totalFrames: 1024, reservedFrames: 16 });
  const table = new ProcessTable({ physical: phys });
  table.create({ name: 'init', ppid: 0, uid: 0 });
  const alice = table.create({ name: 'alice', ppid: 1, uid: 1000 });
  const bob = table.create({ name: 'bob', ppid: 1, uid: 1001 });
  assert.throws(() => table.kill(bob.pid, SIGNALS.SIGTERM, { sender: alice }),
    (e) => e.errno === ERRNO.EPERM);
  assert.equal(table.kill(alice.pid, 0, { sender: alice }), 1); // existence check
  assert.throws(() => table.kill(9999, SIGNALS.SIGTERM, { sender: alice }),
    (e) => e.errno === ERRNO.ESRCH);
});

// ---------- syscalls & kernel integration ----------
test('kernel: boot, spawn, console write, exit, ps/meminfo', () => {
  const kernel = new Kernel();
  kernel.boot();
  kernel.spawn('hello', {
    program: (proc, k) => { k.syscall(proc, 'write', 1, 'hi paw\n'); return 'exit'; },
  });
  kernel.run(50);
  assert.equal(kernel.consoleOutput, 'hi paw\n');
  assert.match(kernel.ps(), /init/);
  assert.match(kernel.meminfo(), /MemTotal/);
  assert.match(kernel.dmesg(), /booting/);
  assert.equal(kernel.stats().processes.totalExits, 1);
});
test('syscalls: unknown number is -ENOSYS, errors are negative errno', () => {
  const kernel = new Kernel(); kernel.boot();
  const proc = kernel.spawn('probe');
  assert.equal(kernel.syscall(proc, 9999), -ERRNO.ENOSYS);
  assert.equal(kernel.syscall(proc, 'close', 999), -ERRNO.EBADF);
  assert.equal(kernel.syscall(proc, 'getpid'), proc.pid);
  assert.equal(kernel.syscall(proc, 'uname').sysname, 'TempleOS-paw');
  assert.ok(kernel.syscall(proc, 'clock_gettime').ticks >= 0);
});
test('syscalls: file create/write/read/seek via open', () => {
  const kernel = new Kernel(); kernel.boot();
  const proc = kernel.spawn('files');
  const fd = kernel.syscall(proc, 'open', '/tmp/note.txt', O_RDWR | O_CREAT);
  assert.ok(fd >= 3);
  assert.equal(kernel.syscall(proc, 'write', fd, 'sata andagi'), 11);
  assert.equal(kernel.syscall(proc, 'lseek', fd, 5, 0), 5);
  assert.equal(dec(kernel.syscall(proc, 'read', fd, 6)), 'andagi');
  assert.equal(kernel.syscall(proc, 'fstat', fd).size, 11);
  assert.equal(kernel.syscall(proc, 'open', '/nope.txt', O_RDONLY), -ERRNO.ENOENT);
  const nullFd = kernel.syscall(proc, 'open', '/dev/null', O_WRONLY);
  assert.equal(kernel.syscall(proc, 'write', nullFd, 'discarded'), 9);
  const zeroFd = kernel.syscall(proc, 'open', '/dev/zero', O_RDONLY);
  assert.deepEqual([...kernel.syscall(proc, 'read', zeroFd, 4)], [0, 0, 0, 0]);
});
test('syscalls: mmap/mprotect/brk through the table', () => {
  const kernel = new Kernel(); kernel.boot();
  const proc = kernel.spawn('mapper');
  const addr = kernel.syscall(proc, 'mmap', 0, PAGE_SIZE, PROT_READ | PROT_WRITE,
    MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  assert.ok(addr > 0);
  proc.addressSpace.write(addr, enc('mapped!'));
  assert.equal(kernel.syscall(proc, 'mprotect', addr, PAGE_SIZE, PROT_READ), 0);
  assert.throws(() => proc.addressSpace.writeByte(addr, 1), PageFault);
  assert.equal(kernel.syscall(proc, 'munmap', addr, PAGE_SIZE), 0);
  const brk = kernel.syscall(proc, 'brk');
  assert.ok(kernel.syscall(proc, 'brk', brk + PAGE_SIZE) >= brk + PAGE_SIZE);
});
test('kernel: pipe producer/consumer with blocking read', () => {
  const kernel = new Kernel(); kernel.boot();
  const parent = kernel.spawn('parent');
  const [rfd, wfd] = kernel.syscall(parent, 'pipe');
  let received = null;
  let consumerStage = 0;
  const consumer = kernel.spawn('consumer', {
    parent,
    program: (proc, k) => {
      if (consumerStage === 0) {
        consumerStage = 1;
        const result = k.syscall(proc, 'read', rfd, 64);
        if (result && result.blocked) return 'block';
        received = dec(result);
        return 'exit';
      }
      if (proc.lastSyscallResult instanceof Uint8Array) {
        received = dec(proc.lastSyscallResult);
        return 'exit';
      }
      return undefined;
    },
  });
  // Consumer inherits parent's fds only via fork; give it the read end.
  consumer.fdTable.install(parent.fdTable.get(rfd).ref());
  let produced = false;
  kernel.spawn('producer', {
    parent,
    program: (proc, k) => {
      if (!produced) {
        produced = true;
        k.syscall(parent, 'write', wfd, 'through the pipe');
      }
      return 'exit';
    },
  });
  kernel.run(200);
  assert.equal(received, 'through the pipe');
});
test('kernel: fork + wait4 program collects child exit code', () => {
  const kernel = new Kernel(); kernel.boot();
  let childPid = null;
  let waited = null;
  let stage = 0;
  kernel.spawn('forker', {
    program: (proc, k) => {
      if (proc.justForked) return 7; // fork returned 0 in the child
      if (proc.lastSyscallResult && proc.lastSyscallResult.pid) {
        waited = proc.lastSyscallResult; // wait4 retry result after wakeup
        return 'exit';
      }
      if (stage === 0) { stage = 1; childPid = k.syscall(proc, 'fork'); return undefined; }
      const result = k.syscall(proc, 'wait4', childPid, 0);
      if (result && result.blocked) return 'block';
      waited = result;
      return 'exit';
    },
  });
  kernel.run(300);
  assert.ok(childPid > 1);
  assert.equal(waited.exitCode, 7);
});
test('kernel: nanosleep blocks then wakes; alarm delivers SIGALRM', () => {
  const kernel = new Kernel(); kernel.boot();
  let wokeAt = null;
  let sleepStage = 0;
  const sleeper = kernel.spawn('sleeper', {
    program: (proc, k) => {
      if (sleepStage === 0) { sleepStage = 1; k.syscall(proc, 'nanosleep', 10); return undefined; }
      wokeAt = k.tickCount;
      return 'exit';
    },
  });
  let alarmed = false;
  const alarmee = kernel.spawn('alarmee', {
    program: (proc, k) => {
      if (!alarmed) { alarmed = true; k.setAlarm(proc, 5); }
      return undefined;
    },
  });
  alarmee.signals.setHandler(SIGNALS.SIGALRM, () => { alarmee.exitCode = 3; });
  kernel.run(100);
  assert.ok(wokeAt >= 10, `wokeAt=${wokeAt}`);
  assert.ok(sleeper.isZombie);
  assert.equal(alarmee.exitCode, 3);
});
test('kernel: futex syscall wait/wake across processes', () => {
  const kernel = new Kernel(); kernel.boot();
  const waiter = kernel.spawn('waiter');
  const addr = kernel.syscall(waiter, 'mmap', 0, PAGE_SIZE, PROT_READ | PROT_WRITE,
    MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  kernel.writeFutexWord(waiter, addr, 1);
  const result = kernel.syscall(waiter, 'futex', addr, FUTEX_WAIT | FUTEX_PRIVATE_FLAG, 1);
  assert.equal(result.status, 'waiting');
  assert.equal(waiter.state, 'blocked');
  // Wrong expected value would have been EAGAIN; wake from same pid namespace.
  const woken = kernel.syscall(waiter, 'futex', addr, FUTEX_WAKE | FUTEX_PRIVATE_FLAG, 1);
  assert.equal(woken, 1);
  assert.equal(waiter.state, 'ready');
  assert.equal(kernel.syscall(waiter, 'futex', addr, FUTEX_WAIT | FUTEX_PRIVATE_FLAG, 99),
    -ERRNO.EAGAIN);
});
test('kernel: SIGKILL cannot be blocked or caught', () => {
  const kernel = new Kernel(); kernel.boot();
  const proc = kernel.spawn('doomed', { program: () => undefined });
  proc.signals.setMask(SIG_BLOCK, [SIGNALS.SIGTERM]);
  kernel.kill(proc.pid, SIGNALS.SIGTERM);
  kernel.run(10);
  assert.ok(proc.isAlive); // SIGTERM blocked
  kernel.kill(proc.pid, SIGNALS.SIGKILL);
  kernel.run(10);
  assert.ok(proc.isZombie);
  assert.equal(proc.exitSignal, SIGNALS.SIGKILL);
});
test('kernel: stats aggregate every subsystem', () => {
  const kernel = new Kernel();
  kernel.boot();
  kernel.syscalls.tracing = true;
  const proc = kernel.spawn('traced');
  kernel.syscall(proc, 'getpid');
  kernel.syscall(proc, 'write', 1, 'x');
  const stats = kernel.stats();
  assert.ok(stats.physical.totalFrames > 0);
  assert.ok(stats.tlb.capacity > 0);
  assert.ok(stats.scheduler.levels >= 4);
  assert.ok(stats.syscalls.byName.getpid >= 1);
  assert.match(kernel.syscalls.formatTrace(), /getpid/);
  kernel.shutdown();
});
