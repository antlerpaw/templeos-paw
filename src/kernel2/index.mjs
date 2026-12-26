// TempleOS-paw run9 kernel2: paging/TLB, VM+COW, processes/signals,
// MLFQ scheduling, syscalls, pipes, futexes and an ELF loader simulation.
export * from './constants.mjs';
export { PhysicalMemory, createPhysicalMemory } from './frames.mjs';
export {
  PageFault, PageTable, TLB, MMU, decomposeAddress, composeAddress,
  encodePTE, pteToProt, protToPteFlags,
} from './paging.mjs';
export { VMRegion, AddressSpace, createAddressSpace } from './vm.mjs';
export {
  buildElf, parseElf, validateElf, loadElf, elfSummary, isElf,
  pfToProt, protToPf, ET_EXEC, ET_DYN, EM_X86_64, PT_LOAD, PT_INTERP,
  PF_R, PF_W, PF_X,
} from './elf.mjs';
export {
  Pipe, OpenFile, FileDescriptorTable, createPipePair, makeStdio,
} from './pipes.mjs';
export { FutexTable, FutexWaiter, FutexMutex, FutexCondition } from './futex.mjs';
export { MLFQScheduler, createScheduler, initSched } from './scheduler.mjs';
export { Process, ProcessTable, SignalState } from './process.mjs';
export { SyscallDispatcher, createSyscallTable, installDemoProgram } from './syscalls.mjs';
export { Kernel, createKernel } from './kernel.mjs';
